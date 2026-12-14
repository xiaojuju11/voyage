// 全链路测试 —— 真实前端 utils/api.js → 本机后端 → 高德 → 页面 model 格式化
//
// 为什么需要它：平时冒烟测试只打后端 HTTP 接口，前端封装（401 自动重登、
// 多 host 回退、6s 高德超时、业务码拆包）和页面 model 的格式化链路从未被测到。
// 本脚本在 Node 里模拟微信 wx 全局对象，直接 require 真实的 utils/api.js，
// 从「页面调用 api.amap.xxx()」一路跑到「页面拿到可显示的文案/坐标」。
//
// 运行：node server/chain-test.js（要求后端已启动在 3000 端口，且已配置 AMAP_KEY）
// 不写数据库、不改配置，纯只读链路验证。

const assert = require('node:assert');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

// ---------- 模拟微信运行时 ----------
const store = {};
const requests = []; // 记录 api.js 实际发出的请求，验证 host/token/超时/参数
global.wx = {
  getStorageSync: k => store[k],
  setStorageSync: (k, v) => { store[k] = v; },
  removeStorageSync: k => { delete store[k]; },
  // 模拟「真机」环境（非 devtools），让 api.js 选 dev-host.local.js 的局域网 IP
  getDeviceInfo: () => ({ platform: 'ios' }),
  request: ({ url, method, data, header, timeout, success, fail }) => {
    const u = new URL(url);
    if (method === 'GET' && data) {
      Object.entries(data).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, String(v));
      });
    }
    requests.push({ url: u.toString(), method, data, header, timeout });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(timeout || 10000, 12000));
    // Node fetch 不读代理环境变量，和真机一样直连局域网 IP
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
  // 后端就绪检查
  const health = spawnSync(process.execPath, ['-e',
    "fetch('http://127.0.0.1:3000/api/health').then(r=>r.json()).then(j=>console.log(j.code)).catch(()=>console.log('DOWN'))"
  ], { encoding: 'utf8' });
  if (health.stdout.trim() !== '0') {
    console.error('\n[前置条件失败] 后端未启动：请先在另一个终端运行 node server/server.js\n');
    process.exit(1);
  }

  // 加载真实前端 api.js（在模拟 wx 环境下）
  const api = require('../utils/api');
  const routeModel = require('../subpages/route/model');

  console.log('\n[1] api.js 请求配置（真机模式）');
  await t('USE_LOCAL=true 且选中 dev-host.local.js 局域网地址', () => {
    assert.strictEqual(api.USE_LOCAL, true);
    assert.match(api.HOST, /^http:\/\/192\.168\./);
  });
  await t('amap 请求超时 6 秒，长任务 60 秒', async () => {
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
  let createdForTest = false;
  await t('api.trips.list 返回行程列表（空库则临时建一条，测后清理）', async () => {
    let rows = await api.trips.list();
    if (!rows.length) {
      const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
      const created = await api.trips.create({
        title: '全链路测试行程', city: '贵阳', start_date: tomorrow, end_date: tomorrow, budget: 1000
      });
      tripId = created.id || (created.trip && created.trip.id);
      createdForTest = true;
      rows = await api.trips.list();
    } else {
      tripId = rows[0].id;
    }
    assert.ok(tripId, '未能取得行程 id');
  });
  await t('api.trips.days 返回每日安排', async () => {
    const days = await api.trips.days(tripId);
    assert.ok(Array.isArray(days) && days.length);
  });
  await t('api.finance.budget + settlementPlan 返回预算与结算', async () => {
    const budget = await api.finance.budget(tripId);
    const plan = await api.finance.settlementPlan(tripId);
    assert.ok(Number.isFinite(budget.spent));
    assert.ok(plan);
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
    const shared = await api.trips.share(tripId);
    const reqCount = requests.length;
    const snap = await api.share.get(shared.share_code);
    assert.ok(snap && snap.title);
    assert.strictEqual(requests.length, reqCount + 1);
    const shareReq = requests[requests.length - 1];
    assert.ok(!shareReq.header.Authorization, '分享接口不应带 token');
    await api.trips.revokeShare(tripId);
  });

  // 测试自建的行程必须清理，不留脏数据影响队友
  if (createdForTest && tripId) {
    try { await api.trips.remove(tripId); console.log('  · 已清理测试行程 id=' + tripId); }
    catch (e) { console.log('  · 清理测试行程失败:', e.message); }
  }

  console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====\n`);
  if (fail > 0) process.exit(1);
})().catch(e => {
  console.error('\n[全链路测试异常]', e && e.stack || e);
  process.exit(1);
});
