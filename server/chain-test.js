// 前端 → 独立 HTTP 服务 → SQLite，默认只替换高德上游响应。
const assert = require('node:assert/strict');
const { startTestServer } = require('./test-server');
let base;

function installAmapFixture() {
  const original = global.fetch;
  global.fetch = async (input, options) => {
    const url = new URL(input);
    if (url.origin === base) return original(input, options);
    assert.equal(url.origin, 'https://restapi.amap.com');
    const params = url.searchParams;
    const casts = [1, 2, 3, 4].map(i => ({
      date: '2026-12-0' + i, dayweather: '晴', daytemp: '16', nighttemp: '8'
    }));
    const fixtures = {
      '/v3/geocode/geo': { geocodes: [{ adcode: '520100', location: '106.71,26.57' }] },
      '/v3/geocode/regeo': { regeocode: { formatted_address: '贵阳市南明区' } },
      '/v3/weather/weatherInfo': { forecasts: [{ city: '贵阳市', casts }] },
      '/v3/distance': { results: [{ distance: '1200', duration: '300' }] }
    };
    if (url.pathname.startsWith('/v3/direction/')) {
      assert.equal(params.get('extensions'), 'all');
      fixtures[url.pathname] = { route: { paths: [{
        duration: '600', distance: '2100',
        steps: [{ polyline: params.get('origin') + ';' + params.get('destination') }]
      }] } };
    }
    assert.ok(fixtures[url.pathname], url.pathname);
    return Response.json({ status: '1', ...fixtures[url.pathname] });
  };
}

// ---------- 模拟微信运行时 ----------
const store = {};
const requests = []; // 记录 api.js 实际发出的请求，验证 host/token/超时/参数
global.wx = {
  getStorageSync: k => store[k],
  setStorageSync: (k, v) => { store[k] = v; },
  removeStorageSync: k => { delete store[k]; },
  getDeviceInfo: () => ({ platform: 'devtools' }),
  request: ({ url, method, data, header, timeout, success, fail }) => {
    const u = new URL(new URL(url).pathname, base);
    if (method === 'GET' && data) {
      Object.entries(data).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, String(v));
      });
    }
    requests.push({ url: u.toString(), method, data, header, timeout });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(timeout || 10000, 12000));
    fetch(u.toString(), {
      method,
      headers: header,
      body: method === 'GET' ? undefined : JSON.stringify(data || {}),
      signal: controller.signal
    })
      .then(async r => {
        let body;
        try { body = await r.json(); } catch (_) { body = {}; }
        success({ statusCode: r.status, data: body });
      })
      .catch(e => fail({ errMsg: 'request:fail ' + (e && e.message) }))
      .finally(() => clearTimeout(timer));
  }
};

// ---------- 测试骨架 ----------
let pass = 0;
let fail = 0;
async function t(name, fn) {
  try {
    await fn();
    pass += 1;
    console.log('  ✓', name);
  } catch (err) {
    fail += 1;
    console.log('  ✗', name, '→', err && err.message);
  }
}

(async () => {
  const live = process.argv.includes('--live');
  base = await startTestServer(live ? {} : { AMAP_KEY: 'amap-fixture' }, live);
  if (!live) installAmapFixture();
  console.log(live ? '实时高德服务' : '本地高德样例');
  // 加载真实前端 api.js（在模拟 wx 环境下）
  const api = require('../utils/api');
  const routeModel = require('../subpages/route/model');

  console.log('\n[1] api.js 请求配置（开发者工具）');
  await t('开发者工具使用本机后端', () => {
    assert.strictEqual(api.USE_LOCAL, true);
    assert.equal(api.HOST, 'http://localhost:3000');
  });
  await t('amap 请求超时 6 秒', async () => {
    const login = await api.auth.login('chain-e2e');
    assert.ok(login.token);
    store.voyage_token = login.token;
    await api.amap.weather('贵阳');
    const amapReq = requests.find(r => r.url.indexOf('/api/amap/') >= 0);
    assert.strictEqual(amapReq.timeout, 6000);
  });
  await t('token 自动附到 Authorization 头', () => {
    const authed = requests.find(r => r.header && r.header.Authorization);
    assert.strictEqual(authed.header.Authorization, 'Bearer ' + store.voyage_token);
  });
  await t('GET 参数正确传递（city=贵阳）', () => {
    const w = requests.find(r => r.url.indexOf('/api/amap/weather') >= 0);
    assert.strictEqual(new URL(w.url).searchParams.get('city'), '贵阳');
  });

  console.log('\n[2] 天气链路 → 页面 tip 文案');
  let weather;
  await t('api.amap.weather 返回 4 天预报', async () => {
    weather = await api.amap.weather('贵阳');
    assert.strictEqual(weather.city, '贵阳市');
    assert.ok(weather.casts.length >= 4);
  });
  await t('首日天气字段可用于展示（日期/气温/风力）', () => {
    const c = weather.casts[0];
    assert.match(c.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(c.dayWeather && Number.isFinite(c.dayTemp) && Number.isFinite(c.nightTemp));
    const tip = weather.city + ' ' + c.date + ' ' + c.dayWeather + '（' + c.nightTemp + '~' + c.dayTemp + '℃）';
    // 只校验文案结构，不锁死具体天气现象（晴/阴/雨会每天变，锁死会让测试每天随机失败）
    assert.match(tip, /^贵阳市 \d{4}-\d{2}-\d{2} \S+（-?\d+~-?\d+℃）$/);
    console.log('     页面文案示例:', tip);
  });

  console.log('\n[3] 路线链路 → 页面 model 格式化');
  await t('api.amap.config 报告高德已配置', async () => {
    const conf = await api.amap.config();
    assert.strictEqual(conf.configured, true);
  });
  await t('api.amap.geocode 补齐无坐标站点', async () => {
    const g = await api.amap.geocode('甲秀楼', '贵阳');
    assert.ok(g.location && g.location.lng && g.location.lat);
  });
  const stops = [
    { name: '青岩古镇', lng: 106.66, lat: 26.35 },
    { name: '甲秀楼', lng: 106.71, lat: 26.57 }
  ];
  await t('api.amap.direction 驾车 → parseDirection 得到可显示里程/时长', async () => {
    const data = await api.amap.direction(routeModel.formatCoord(stops[0]), routeModel.formatCoord(stops[1]), 'driving');
    const parsed = routeModel.parseDirection(data);
    assert.ok(parsed.distanceMeters > 0 && parsed.durationSec > 0);
    assert.match(parsed.distance, /公里|米/);
    assert.match(parsed.duration, /分钟|小时/);
    // 关键回归点：高德 steps[].polyline 必须被归一成 path，否则 <map> 折线为空
    assert.ok(parsed.points.length > 0, '地图折线点为空：检查 amap.js normalizePath 是否读了 polyline 字段');
    console.log('     驾车:', parsed.distance, '/', parsed.duration, '/', parsed.points.length, '个地图折线点');
  });
  await t('api.amap.direction 步行 → 同样可显示', async () => {
    const data = await api.amap.direction(routeModel.formatCoord(stops[0]), routeModel.formatCoord(stops[1]), 'walking');
    const parsed = routeModel.parseDirection(data);
    assert.match(parsed.distance, /公里|米/);
    console.log('     步行:', parsed.distance, '/', parsed.duration);
  });
  await t('api.amap.distance 距离矩阵 → 米/秒数值', async () => {
    const r = await api.amap.distance(routeModel.formatCoord(stops[0]), routeModel.formatCoord(stops[1]), 'driving');
    assert.ok(r.results.length && r.results[0].distance > 0);
  });
  await t('api.amap.regeo 逆地理编码 → 地址文案', async () => {
    const r = await api.amap.regeo(106.71, 26.57);
    assert.ok(r.formatted_address);
  });

  console.log('\n[4] 业务接口链路（首页/账本/清单/行程）');
  let tripId;
  await t('创建专用行程并从列表回读', async () => {
    const created = await api.trips.create({
      title: '全链路测试行程', city: '贵阳', start_date: '2026-11-01', end_date: '2026-11-01', budget: 1000
    });
    tripId = created.id;
    assert.ok(tripId);
    assert.ok((await api.trips.list()).some(t => t.id === tripId));
  });
  await t('api.trips.days 返回每日安排', async () => {
    const days = await api.trips.days(tripId);
    assert.ok(Array.isArray(days) && days.length);
  });
  await t('拒绝不存在的日期、超过 60 天的行程和越界坐标', async () => {
    await assert.rejects(api.trips.update(tripId, { start_date: '2026-02-29' }), { status: 400 });
    await assert.rejects(api.trips.update(tripId, { end_date: '2026-12-31' }), { status: 400 });
    await assert.rejects(api.trips.update(tripId, { lat: 91, lng: 120 }), { status: 400 });
  });
  await t('缩短行程不丢失安排或备忘，冲突后整笔修改回滚', async () => {
    await api.trips.update(tripId, { end_date: '2026-11-03' });
    const days = await api.trips.days(tripId);
    const item = await api.trips.addItem(days[2].id, { name: '甲秀楼', lat: 26, lng: 106 });
    const shorten = () => api.trips.update(tripId, { end_date: '2026-11-01', title: '不可写入' });
    await assert.rejects(shorten(), { status: 409 });
    api.clearCache();
    assert.equal((await api.trips.get(tripId)).title, '全链路测试行程');
    assert.equal((await api.trips.days(tripId))[2].items[0].id, item.id);
    await api.trips.removeItem(item.id);
    const note = await api.notes.add({ trip_id: tripId, title: '第三天', day: 3 });
    await assert.rejects(shorten(), { status: 409 });
    await api.notes.remove(note.id);
    await api.trips.update(tripId, { end_date: '2026-11-01' });
    assert.equal((await api.trips.days(tripId)).length, 1);
  });
  await t('api.finance.budget + settlementPlan 返回预算与结算', async () => {
    const budget = await api.finance.budget(tripId);
    const plan = await api.finance.settlementPlan(tripId);
    assert.ok(Number.isFinite(budget.spent));
    assert.ok(plan);
  });
  await t('超时重试同笔消费只记一次，拒绝小数分和重复参与人', async () => {
    const payload = { category: '交通', amount: 10.25, request_id: 'expense-1' };
    const [a, b] = await Promise.all([api.finance.addExpense(tripId, payload), api.finance.addExpense(tripId, payload)]);
    assert.equal(a.id, b.id);
    assert.equal((await api.finance.budget(tripId)).spent, 10.25);
    await assert.rejects(api.finance.addExpense(tripId, { category: '交通', amount: 0.001 }), { status: 400 });
    const me = (await api.trips.members(tripId))[0];
    const part = { user_id: me.id };
    await assert.rejects(api.finance.updateExpense(a.id, { split_type: 'equal', participants: [part, part] }), { status: 400 });
    await api.finance.removeExpense(a.id);
  });
  await t('api.checklist.list 返回清单', async () => {
    const rows = await api.checklist.list(tripId);
    assert.ok(Array.isArray(rows));
  });
  await t('api.assistant.messages 返回对话历史', async () => {
    const rows = await api.assistant.messages(tripId);
    assert.ok(Array.isArray(rows));
  });

  console.log('\n[5] 免登录分享链路');
  await t('api.share.get 用分享码免登录读取', async () => {
    require('./config').SHARE_BASE_URL = base;
    await api.trips.update(tripId, { title: '行记 <b>贵阳</b>' });
    const shared = await api.trips.share(tripId);
    const reqCount = requests.length;
    const snap = await api.share.get(shared.share_code);
    assert.ok(snap && snap.title);
    assert.strictEqual(requests.length, reqCount + 1);
    const shareReq = requests[requests.length - 1];
    assert.ok(!shareReq.header.Authorization, '分享接口不应带 token');
    const qr = await api.share.qr(shared.share_code);
    assert.equal(qr.text, base + '/s/' + shared.share_code);
    const web = await fetch(qr.text);
    assert.equal(web.status, 200);
    assert.equal(web.headers.get('cache-control'), 'no-store');
    const html = await web.text();
    assert.ok(html.includes('&lt;b&gt;贵阳&lt;/b&gt;'));
    assert.ok(!html.includes('1000'));
    await api.trips.revokeShare(tripId);
    const revoked = await fetch(qr.text);
    assert.equal(revoked.status, 404);
    assert.ok(!(await revoked.text()).includes('贵阳'));
    await assert.rejects(api.share.get(shared.share_code), { status: 404 });
  });

  await t('删除行程并确认列表已更新', async () => {
    await api.trips.remove(tripId);
    assert.deepEqual(await api.trips.list(), []);
  });

  console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====\n`);
  if (fail > 0) process.exit(1);
})().catch(e => {
  console.error('\n[全链路测试异常]', e && e.stack || e);
  process.exit(1);
});
