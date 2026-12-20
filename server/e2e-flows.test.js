'use strict';

// 全模块 5 条核心路径端到端回归测试（Phase 3 收口验收）
// 启动独立内存 SQLite 后端，通过真实 utils/api.js + 页面模块验证 5 条跨模块闭环。
const assert = require('node:assert/strict');
const { startTestServer } = require('./test-server');

const storage = new Map();
const navLog = [];
let pagesStack = [];
const app = { globalData: {} };
let base = '';

global.getApp = () => app;
global.getCurrentPages = () => pagesStack;
global.wx = {
  getStorageSync: k => storage.get(k),
  setStorageSync: (k, v) => { storage.set(k, v); },
  setStorage: ({ key, data }) => { storage.set(key, data); },
  removeStorageSync: k => { storage.delete(k); },
  getStorageInfoSync: () => ({ keys: [...storage.keys()] }),
  getDeviceInfo: () => ({ platform: 'devtools' }),
  getWindowInfo: () => ({ statusBarHeight: 44, windowHeight: 844, windowWidth: 390 }),
  getMenuButtonBoundingClientRect: () => ({ top: 48, height: 32 }),
  showLoading() {},
  hideLoading() {},
  showToast() {},
  showShareMenu() {},
  hideShareMenu() {},
  setNavigationBarTitle() {},
  pageScrollTo() {},
  onKeyboardHeightChange() {},
  offKeyboardHeightChange() {},
  showModal(opts) { if (opts && opts.success) opts.success({ confirm: true }); },
  navigateTo(opts) { navLog.push({ type: 'navigateTo', url: opts && opts.url }); },
  navigateBack(opts) { navLog.push({ type: 'navigateBack', delta: (opts && opts.delta) || 1 }); },
  switchTab(opts) { navLog.push({ type: 'switchTab', url: opts && opts.url }); },
  redirectTo(opts) { navLog.push({ type: 'redirectTo', url: opts && opts.url }); },
  request({ url, method, data, header, timeout, success, fail }) {
    const u = new URL(new URL(url).pathname, base);
    if (method === 'GET' && data) {
      Object.entries(data).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, String(v));
      });
    }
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

function loadPage(relPath) {
  let def;
  global.Page = p => { def = p; };
  delete require.cache[require.resolve(relPath)];
  require(relPath);
  const inst = Object.assign({}, def, {
    data: JSON.parse(JSON.stringify(def.data || {}))
  });
  inst.setData = function (patch, cb) {
    for (const [k, v] of Object.entries(patch || {})) {
      if (k.includes('.')) {
        const parts = k.split('.');
        let cur = this.data;
        for (let i = 0; i < parts.length - 1; i++) cur = cur[parts[i]];
        cur[parts[parts.length - 1]] = v;
      } else {
        this.data[k] = v;
      }
    }
    if (typeof cb === 'function') cb();
  };
  return inst;
}

function makeMockCanvasCtx() {
  const fills = [];
  const strokes = [];
  const texts = [];
  return {
    fills,
    strokes,
    texts,
    set fillStyle(v) {
      assert.ok(v && v !== 'undefined', 'Canvas fillStyle 不得为 undefined: ' + v);
      fills.push(v);
    },
    set strokeStyle(v) {
      assert.ok(v && v !== 'undefined', 'Canvas strokeStyle 不得为 undefined: ' + v);
      strokes.push(v);
    },
    lineWidth: 1,
    font: '',
    textBaseline: 'alphabetic',
    textAlign: 'left',
    save() {},
    restore() {},
    translate() {},
    rotate() {},
    scale() {},
    clearRect() {},
    fillRect() {},
    strokeRect() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    arcTo() {},
    arc() {},
    clip() {},
    fill() {},
    stroke() {},
    setLineDash() {},
    drawImage() {},
    measureText(s) { return { width: String(s || '').length * 14 }; },
    fillText(t) { texts.push(String(t || '')); }
  };
}

let passed = 0;
async function check(name, fn) {
  await fn();
  passed += 1;
  console.log('  ✓', name);
}

(async () => {
  base = await startTestServer({});
  const api = require('../utils/api');
  const tripDetailModel = require('../subpages/trip-detail/model');
  const routeModel = require('../subpages/route/model');
  const posterDraw = require('../subpages/share-poster/poster-draw');
  const favoritesModel = require('../pages/favorites/model');

  const login = await api.auth.login('e2e-user');
  storage.set('voyage_token', login.token);
  storage.set('voyage_user', login.user);

  console.log('\n[路径 A] 创建与排程（AI 规划 -> 行程详情住宿防回弹 -> 排序与优化）');
  let tripId;
  let days;
  await check('AI quick 生成草稿并原子保存为新行程', async () => {
    const draft = await api.planner.quick({ city: '成都', days: 3, start_date: '2026-10-01', preferences: '美食优先' });
    assert.equal(draft.days.length, 3);
    assert.ok(draft.days[0].items.length >= 3);
    // 模拟草稿删掉第 1 天最后一项再保存
    draft.days[0].items.pop();
    const created = await api.planner.save({
      title: draft.title || '成都慢游',
      city: '成都',
      start_date: '2026-10-01',
      end_date: '2026-10-03',
      days: draft.days
    });
    tripId = String(created.id);
    days = await api.trips.days(tripId, { noCache: true });
    assert.equal(days.length, 3);
    assert.ok(days[0].items.length >= 2);
  });

  await check('住宿保存与删除后 fetchStay 返回空默认态，不回弹旧缓存', async () => {
    const saved = await tripDetailModel.persistStay(tripId, {
      name: '宽窄巷子院落酒店', address: '成都市青羊区', phone: '028-88886666', note: '近地铁'
    });
    assert.equal(saved.synced, true);
    const loaded = await tripDetailModel.fetchStay(tripId, '成都', 2);
    assert.equal(loaded.name, '宽窄巷子院落酒店');
    const delRes = await tripDetailModel.deleteStay(tripId, '成都', 2);
    assert.equal(delRes.synced, true);
    // 即使缓存被旧逻辑污染，服务端返回 null 时也必须清空缓存并返回空住宿
    storage.set('voyage.ljy.stay.' + tripId, { name: '脏缓存酒店', meta: '旧' });
    const afterDel = await tripDetailModel.fetchStay(tripId, '成都', 2);
    assert.equal(afterDel.name, '');
    assert.equal(storage.get('voyage.ljy.stay.' + tripId), undefined);
  });

  await check('手动排序与一键路线优化均落库生效，路线模型正确格式化', async () => {
    const d0 = days[0];
    const ids = d0.items.map(i => i.id);
    await api.trips.saveDayOrder(d0.id, ids.slice().reverse());
    const reordered = await api.trips.reorderDay(d0.id);
    assert.ok(Array.isArray(reordered.items));
    const parsed = routeModel.parseDirection({
      paths: [{ distance: 3500, duration: 720, steps: [{ path: '104.06,30.67;104.07,30.68' }] }]
    });
    assert.equal(parsed.points.length, 2);
    assert.match(parsed.distance, /公里/);
  });

  console.log('\n[路径 B] 发现与跨页联动（收藏 -> 加入第 2 天 -> trip-detail 消费 pendingDayId）');
  await check('景点收藏/取消闭环与加入第 2 天自动回切目标日期', async () => {
    const list = await favoritesModel.listSpots('青岩古镇');
    assert.ok(list.spots.length >= 1);
    const spot = list.spots[0];
    const favId = await favoritesModel.setFavorite(spot, true);
    assert.ok(favId);
    const favs = await favoritesModel.getFavorites();
    assert.ok(favs.spots.some(s => s.favoriteId === favId));
    await favoritesModel.setFavorite(spot, false, favId);

    const day2Id = String(days[1].id);
    const added = await favoritesModel.joinTrip(spot, tripId, day2Id);
    assert.equal(added, true);

    const detail = loadPage('../subpages/trip-detail/trip-detail');
    detail.tripId = tripId;
    detail.pendingDayId = day2Id;
    detail.loadedOnce = false;
    detail.routeCache = {};
    await detail.fetchDays(tripId);
    assert.equal(detail.data.dayIndex, 1, 'trip-detail 应消费 pendingDayId 并切到第 2 天');
    assert.equal(detail.pendingDayId, '');
  });

  console.log('\n[路径 C] 记账与分摊闭环（旅伴增删 -> 多种分摊 -> 还款与撤销）');
  await check('添加并移除未记账旅伴 + 均摊/份额/自定义记账 + 编辑/删除 + 还款与撤销', async () => {
    const added1 = await api.trips.addMember(tripId, '阿泽');
    const azhe = added1.member;
    const added2 = await api.trips.addMember(tripId, '误填旅伴');
    const removable = added2.member;
    const afterRemove = await api.trips.removeMember(tripId, removable.id);
    assert.ok(!afterRemove.some(m => m.id === removable.id));

    const me = afterRemove.find(m => m.is_me);
    const e1 = await api.finance.addExpense(tripId, {
      category: '交通', amount: 300, note: '高铁票', spent_on: '2026-10-01',
      payer_id: me.id, split_type: 'equal', participants: [{ user_id: me.id }, { user_id: azhe.id }]
    });
    const e2 = await api.finance.addExpense(tripId, {
      category: '住宿', amount: 300, note: '民宿', spent_on: '2026-10-01',
      payer_id: me.id, split_type: 'by_share', participants: [{ user_id: me.id, share: 2 }, { user_id: azhe.id, share: 1 }]
    });
    const e3 = await api.finance.addExpense(tripId, {
      category: '餐饮', amount: 150, note: '火锅', spent_on: '2026-10-02',
      payer_id: azhe.id, split_type: 'by_custom', participants: [{ user_id: me.id, amount: 100 }, { user_id: azhe.id, amount: 50 }]
    });
    await api.finance.updateExpense(e3.id, { amount: 160, split_type: 'by_custom', participants: [{ user_id: me.id, amount: 100 }, { user_id: azhe.id, amount: 60 }] });
    await api.finance.removeExpense(e2.id);

    const plan1 = await api.finance.settlementPlan(tripId);
    assert.equal(plan1.settled, false);
    assert.equal(plan1.transfers.length, 1);
    const tr = plan1.transfers[0];

    const plan2 = await api.finance.paySettlement(tripId, { from_user_id: tr.from, to_user_id: tr.to, amount: tr.amount });
    assert.equal(plan2.settled, true);
    assert.equal(plan2.payments.length, 1);

    const plan3 = await api.finance.removeSettlementPayment(tripId, plan2.payments[0].id);
    assert.equal(plan3.settled, false);
    await api.finance.removeExpense(e1.id);
    await api.finance.removeExpense(e3.id);
  });

  console.log('\n[路径 D] 行前与助手（日历回跳不压栈 -> 清单/备忘离线保护 -> 助手问答清空）');
  await check('日历识别 subpages/trip-detail/trip-detail 回跳不重复压栈', async () => {
    navLog.length = 0;
    const cal = loadPage('../subpages/calendar/calendar');
    cal.setData({ trip: { id: tripId } });
    pagesStack = [
      { route: 'subpages/trip-detail/trip-detail', tripId },
      { route: 'subpages/calendar/calendar' }
    ];
    cal.goTrip();
    assert.equal(navLog.length, 1);
    assert.equal(navLog[0].type, 'navigateBack');
  });

  await check('清单与备忘录在线 CRUD 跑通，离线状态严格拦截不伪写入', async () => {
    const tpl = await api.checklist.applyTemplate(tripId);
    assert.ok(tpl.added > 0);
    const addedItem = await api.checklist.add(tripId, { text: '相机存储卡' });
    await api.checklist.toggle(addedItem.id, 1);
    await api.checklist.remove(addedItem.id);

    const cl = loadPage('../subpages/checklist/checklist');
    cl.tripId = tripId;
    cl.online = false;
    cl.items = [{ id: '1', text: '旧项', done: false }];
    cl.setData({ newText: '离线测试项', visibleItems: cl.items });
    cl.saveNew();
    assert.equal(cl.items.length, 1, '离线清单不得写入本地假数据');

    const note = await api.notes.add({ trip_id: tripId, title: '行前提醒', body: '带伞', day: 2 });
    await api.notes.update(note.id, { title: '行前提醒(更新)', body: '带折叠伞', day: 2 });
    await api.notes.remove(note.id);

    const np = loadPage('../subpages/notes/notes');
    np.tripId = tripId;
    np.online = false;
    np.notes = [];
    np.setData({ draft: { title: '离线备忘', content: '不应写入', day: 1 } });
    np.saveNote();
    assert.equal(np.notes.length, 0, '离线备忘录不得写入本地假数据');
  });

  await check('AI 助手基于行程上下文问答与清空记录', async () => {
    const reply = await api.assistant.chat('目前预算和安排怎么样', tripId);
    assert.ok(reply && reply.answer);
    const history = await api.assistant.messages(tripId);
    assert.ok(history.length >= 2);
    const cleared = await api.assistant.clear(tripId);
    assert.ok(cleared.deleted >= 2);
  });

  console.log('\n[路径 E] 分享与海报（免登录脱敏快照 -> 编辑风海报绘制 -> 撤销 404）');
  await check('开启分享、免登录读取、Editorial 海报渲染与撤销立即 404', async () => {
    const shared = await api.trips.share(tripId);
    assert.match(shared.share_code, /^[23456789abcdefghjkmnpqrstuvwxyz]{8}$/);
    const snap = await api.share.get(shared.share_code);
    const qr = await api.share.qr(shared.share_code);
    assert.equal(snap.budget, undefined);
    assert.ok(qr.rows.length === qr.size && qr.size >= 21);

    const ctx = makeMockCanvasCtx();
    posterDraw.drawPoster(ctx, {
      title: snap.title,
      city: snap.city,
      range: '10月1日 — 10月3日',
      dayCount: snap.day_count,
      itemCount: snap.item_count,
      owner: snap.owner,
      code: shared.share_code,
      days: snap.days.map((d, i) => ({
        label: 'D' + (i + 1),
        dateText: '10月' + (i + 1) + '日',
        route: d.items.map(x => x.name).slice(0, 3).join(' → ')
      })),
      qr,
      cover: null
    });
    assert.ok(ctx.texts.join('').includes(shared.share_code.toUpperCase()));
    assert.ok(ctx.fills.length > 10);

    await api.trips.revokeShare(tripId);
    await assert.rejects(api.share.get(shared.share_code), { status: 404 });
    await assert.rejects(api.share.qr(shared.share_code), { status: 404 });
  });

  await api.trips.remove(tripId);
  console.log(`\n===== 全模块 5 路径 E2E 验收: ${passed} 通过 / 0 失败 =====\n`);
})().catch(err => {
  console.error('\n[E2E 失败]', err && err.stack || err);
  process.exit(1);
});
