'use strict';
// 新功能集成单测：攻略文本解析 + 行程回收站（软删/恢复/彻底删） + 攻略广场（发布/列表/点赞/复制） + 个人简介
process.env.DB_PATH = ':memory:';
process.env.AMAP_KEY = '';
process.env.LLM_API_KEY = '';
process.env.WX_APPSECRET = '';
process.env.NODE_ENV = 'test';

const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { dispatch } = require('./routes');
const { localParseGuideText } = require('./llm');
const { seedDemo } = require('./seed-demo');

let pass = 0;
let fail = 0;
async function t(name, fn) {
  try {
    await fn();
    pass += 1;
    console.log('  ✓', name);
  } catch (err) {
    fail += 1;
    console.log('  ✗', name, '→', err && err.message ? err.message : err);
  }
}

async function call(method, pathname, body, token, query = {}) {
  const payload = body == null ? '' : JSON.stringify(body);
  const req = Readable.from(payload ? [Buffer.from(payload)] : []);
  req.method = method;
  req.headers = {};
  if (payload) {
    req.headers['content-type'] = 'application/json';
    req.headers['content-length'] = String(Buffer.byteLength(payload));
  }
  if (token) req.headers.authorization = 'Bearer ' + token;

  let statusCode = 200;
  let rawBody = '';
  const res = {
    writeHead(code) { statusCode = code; },
    end(chunk) { if (chunk) rawBody += String(chunk); }
  };
  const handled = await dispatch(req, res, pathname, query);
  assert.equal(handled, true, 'route not handled: ' + method + ' ' + pathname);
  return { status: statusCode, json: JSON.parse(rawBody || '{}') };
}

(async () => {
  console.log('\n[1] 本地攻略文本解析器');
  await t('能识别城市、分天标签、时间前缀、箭头分隔并过滤 Tips', async () => {
    const text = [
      '成都3天2晚超全逛吃攻略！',
      'Day 1：宽窄巷子 → 人民公园喝茶 → 奎星楼街吃串串',
      'Day 2：',
      '08:30 大熊猫繁育研究基地',
      '12:30 建设路小吃街',
      '19:00 九眼桥看夜景',
      'Day 3：武侯祠 → 锦里古街 → 返程',
      'Tips：熊猫基地一定要早去，人均预算 1200 元'
    ].join('\n');
    const plan = localParseGuideText(text, '2026-12-21');
    assert.equal(plan.city, '成都');
    assert.equal(plan.source, 'parser');
    assert.equal(plan.days.length, 3);
    assert.equal(plan.days[0].date, '2026-12-21');
    assert.equal(plan.days[0].items.length, 3);
    assert.equal(plan.days[1].items[0].time, '08:30');
    assert.equal(plan.days[1].items[0].name, '大熊猫繁育研究基地');
    assert.ok(!plan.days[2].items.some(it => /Tips|预算/i.test(it.name)));
  });

  await t('只有城市需求无具体地点时回退城市攻略库', async () => {
    const plan = localParseGuideText('想去杭州玩3天慢节奏', '2026-12-21');
    assert.equal(plan.city, '杭州');
    assert.equal(plan.days.length, 3);
    assert.ok(plan.days[0].items.length >= 3);
  });

  console.log('\n[2] 个人简介 bio 与统计字段');
  const login = await call('POST', '/api/auth/login', { code: 'u1' });
  const token = login.json.data.token;
  await t('PUT /api/profile 保存 bio 并返回完整 stats', async () => {
    const r = await call('PUT', '/api/profile', { nickname: '测试旅人', bio: '爱逛老街和海边' }, token);
    assert.equal(r.status, 200);
    assert.equal(r.json.data.nickname, '测试旅人');
    assert.equal(r.json.data.bio, '爱逛老街和海边');
    assert.equal(typeof r.json.data.stats.trips, 'number');
    assert.equal(typeof r.json.data.stats.trashed, 'number');
    assert.equal(typeof r.json.data.stats.likes, 'number');
  });

  console.log('\n[3] 攻略解析接口 /api/planner/parse');
  let parsedDraft = null;
  await t('POST /api/planner/parse 拒绝过短文本', async () => {
    const r = await call('POST', '/api/planner/parse', { text: '短' }, token);
    assert.equal(r.status, 400);
  });
  await t('POST /api/planner/parse 成功返回可保存草案', async () => {
    const r = await call('POST', '/api/planner/parse', {
      text: '杭州2日慢游\nD1：西湖断桥 → 雷峰塔 → 河坊街\nD2：灵隐寺 → 九溪烟树',
      start_date: '2026-12-25'
    }, token);
    assert.equal(r.status, 200);
    assert.equal(r.json.data.city, '杭州');
    assert.equal(r.json.data.days.length, 2);
    parsedDraft = r.json.data;
  });

  console.log('\n[4] 行程回收站（软删 → 回收站 → 恢复 → 再删 → 彻底删除）');
  const created = await call('POST', '/api/planner/save', {
    title: parsedDraft.title,
    city: parsedDraft.city,
    start_date: '2026-12-25',
    end_date: '2026-12-26',
    days: parsedDraft.days
  }, token);
  const tripId = created.json.data.id;

  await t('DELETE 软删除移入回收站，常规查询返回 404', async () => {
    const del = await call('DELETE', `/api/trips/${tripId}`, null, token);
    assert.equal(del.status, 200);
    assert.equal(del.json.data.trashed, true);
    const get = await call('GET', `/api/trips/${tripId}`, null, token);
    assert.equal(get.status, 404);
    const trash = await call('GET', '/api/trips/trash', null, token);
    assert.ok(trash.json.data.some(x => x.id === tripId));
  });

  await t('POST /restore 恢复后重新出现在行程列表', async () => {
    const res = await call('POST', `/api/trips/${tripId}/restore`, {}, token);
    assert.equal(res.status, 200);
    assert.equal(res.json.data.id, tripId);
    const trash = await call('GET', '/api/trips/trash', null, token);
    assert.ok(!trash.json.data.some(x => x.id === tripId));
  });

  console.log('\n[5] 攻略广场（发布 / 免登录浏览 / 点赞 / 一键抄作业 / 软删联动下架）');
  await t('发布行程为公开攻略并支持免登录浏览详情', async () => {
    const pub = await call('POST', `/api/trips/${tripId}/publish`, { public: true, summary: '周末西湖轻松路线' }, token);
    assert.equal(pub.status, 200);
    assert.equal(pub.json.data.is_public, 1);

    const list = await call('GET', '/api/guides', null, null, { city: '杭州' });
    assert.equal(list.status, 200);
    assert.ok(list.json.data.list.some(g => g.id === tripId));
    assert.equal(list.json.data.list.find(g => g.id === tripId).budget, undefined);

    const detail = await call('GET', `/api/guides/${tripId}`, null, null);
    assert.equal(detail.status, 200);
    assert.equal(detail.json.data.days.length, 2);
  });

  await t('点赞切换与一键复制成我的行程', async () => {
    const l1 = await call('POST', `/api/guides/${tripId}/like`, {}, token);
    assert.equal(l1.json.data.liked, true);
    assert.equal(l1.json.data.like_count, 1);

    const copied = await call('POST', `/api/guides/${tripId}/copy`, { start_date: '2027-01-01' }, token);
    assert.equal(copied.status, 200);
    assert.notEqual(copied.json.data.id, tripId);
    assert.equal(copied.json.data.start_date, '2027-01-01');
    const detailAfter = await call('GET', `/api/guides/${tripId}`, null, token);
    assert.equal(detailAfter.json.data.copy_count, 1);

    // 清理副本（软删 + 彻底删）
    const pdel = await call('DELETE', `/api/trips/${copied.json.data.id}/permanent`, null, token);
    assert.equal(pdel.status, 200);
  });

  await t('彻底删除后无法从回收站或攻略广场访问', async () => {
    await call('DELETE', `/api/trips/${tripId}`, null, token);
    const listAfterTrash = await call('GET', '/api/guides', null, null);
    assert.ok(!listAfterTrash.json.data.list.some(g => g.id === tripId));

    const pdel = await call('DELETE', `/api/trips/${tripId}/permanent`, null, token);
    assert.equal(pdel.status, 200);
    const trash = await call('GET', '/api/trips/trash', null, token);
    assert.ok(!trash.json.data.some(x => x.id === tripId));
  });

  await t('seed-demo 会写入 3 条公开社区精选攻略', async () => {
    const r = seedDemo();
    assert.equal(r.guidesAdded, 3);
    const list = await call('GET', '/api/guides', null, null);
    assert.ok(list.json.data.total >= 3);
  });

  console.log(`\n结果：通过 ${pass} 项，失败 ${fail} 项\n`);
  if (fail > 0) process.exit(1);
})();
