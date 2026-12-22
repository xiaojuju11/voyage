'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const api = require('../utils/api');
const state = { globalData: {} };
global.getApp = () => state;
global.wx = { getStorageSync: k => k === 'voyage_token' ? 'fixture' : null, showToast() {} };
const tick = () => new Promise(resolve => setImmediate(resolve));
function page(name) {
  let page;
  global.Page = p => { page = p; };
  require('../subpages/' + name + '/' + name);
  page.setData = patch => Object.assign(page.data, patch);
  return page;
}

test('写入后新查询独立执行，迟到的旧响应不覆盖缓存', async () => {
  const pending = [];
  wx.request = req => pending.push(req);
  const reply = (i, data) => pending[i].success({ statusCode: 200, data: { code: 0, data } });
  const old = api.trips.list();
  await tick();
  const mutation = api.trips.create({});
  reply(1, {});
  await mutation;
  const fresh = api.trips.list();
  await tick();
  assert.equal(pending.length, 3);
  reply(2, 'new');
  reply(0, 'old');
  await Promise.all([old, fresh]);
  assert.equal(await api.trips.list(), 'new');
  assert.equal(pending.length, 3);
});

test('写请求超时不切换主机重放', async () => {
  let calls = 0;
  wx.request = req => { calls++; req.fail({ errMsg: 'timeout' }); };
  await assert.rejects(api.finance.addExpense(3, {}), { offline: true });
  assert.equal(calls, 1);
});

test('十站全程包含九段，较慢的驾车结果不会覆盖步行路线', async () => {
  const p = page('route');
  p.allDays = [{
    id: 'd1',
    label: 'D1',
    date: '12.20',
    color: '#0D9488',
    stops: Array.from({ length: 10 }, (_, i) => ({
      markerId: i + 1,
      lat: 26,
      lng: 105 + i,
      name: '站' + i,
      seqText: 'D1-' + (i + 1),
      numText: String(i + 1),
      color: '#0D9488'
    }))
  }];
  p.data.dayScope = 'd1';
  p.roadCache = {};
  p.refreshViewState(true);
  p.amapReady = true;
  let resume;
  const slow = new Promise(r => { resume = r; });
  api.amap.direction = async (from, to, mode) => {
    if (mode === 'driving') await slow;
    return { paths: [{ duration: 60, distance: mode === 'walking' ? 100 : 200, steps: [{ path: from + ';' + to }] }] };
  };
  const car = p.loadRoadsForView('car');
  await tick();
  p.data.mode = 'walk';
  await p.loadRoadsForView('walk');
  resume();
  await car;
  assert.equal(p.data.active.distance, '900 米');
  assert.equal(p.data.polyline.length, 9);
  assert.equal(p.data.polyline.at(-1).points.at(-1).longitude, 114);
  p.onLeg({ currentTarget: { dataset: { index: 9 } } });
  await tick();
  assert.equal(p.data.active.distance, '100 米');
  assert.equal(p.data.markers[0].longitude, 113);
  let picked;
  wx.showActionSheet = o => o.success({ tapIndex: o.itemList.length - 1 });
  wx.openLocation = o => { picked = o; };
  p.onLeg({ currentTarget: { dataset: { index: 0 } } });
  p.openNavigation();
  assert.equal(picked.name, '站9');
});

test('切换行程后只显示最新账本，超支显示真实比例', async () => {
  const p = page('budget');
  api.trips.list = async () => [{ id: 1 }, { id: 2 }];
  api.finance.expenses = async id => [{ id }];
  let resume;
  api.finance.budget = id => id === 1 ? new Promise(r => { resume = r; }) : { spent: 123, budget: 100 };
  p.data.tripId = 1;
  const first = p.loadBudgetData();
  await tick();
  p.data.tripId = 2;
  await p.loadBudgetData();
  resume({ spent: 42 });
  await first;
  assert.equal(p.data.billList[0].id, 2);
  assert.equal(p.data.progressPct, 123);
});

test('编辑加载失败不可覆盖原账单，重试保留自定义分类及垫付人', async () => {
  const p = page('expense-edit');
  Object.assign(p.data, { tripId: 2, expenseId: 7, isEdit: true });
  api.trips.members = async () => [{ id: 1 }, { id: 2 }];
  api.finance.getExpense = async () => { throw new Error('加载失败'); };
  let writes = 0;
  api.finance.updateExpense = async () => { writes++; };
  await p.loadMembers();
  await p.saveBill();
  assert.equal(writes, 0);
  assert.equal(p.data.loadError, '加载失败');
  api.finance.getExpense = async () => ({
    trip_id: 2, payer_id: 2, amount: 42, category: '购物', split_type: 'none'
  });
  await p.retry();
  assert.equal(p.data.catList[p.data.catIndex], '购物');
  assert.equal(p.data.payerIndex, 1);
  assert.equal(p.data.membersLoaded, true);
});

test('海报导出按设计稿的两倍输出，拒绝相册权限后允许重试', async () => {
  const poster = page('share-poster');
  const query = { in: () => query, select: () => query, fields: () => query, exec: fn => fn([{ node: {} }]) };
  wx.createSelectorQuery = () => query;
  let exportOptions;
  wx.canvasToTempFilePath = options => {
    exportOptions = options;
    options.success({ tempFilePath: 'local.png' });
  };
  let dialog;
  wx.showModal = options => { dialog = options; };
  wx.saveImageToPhotosAlbum = options => options.fail({ errMsg: 'auth deny' });
  poster.data.stage = 'ready';
  await poster.save();
  assert.equal(exportOptions.destWidth, 1500);
  assert.equal(exportOptions.destHeight, 2360);
  assert.equal(dialog.confirmText, '去设置');
  assert.equal(poster.data.saving, false);
  let saved;
  wx.saveImageToPhotosAlbum = options => { saved = options.filePath; options.success(); };
  await poster.save();
  assert.equal(saved, 'local.png');
});

test('取消开启分享时不创建公开链接', async () => {
  const detail = page('trip-detail');
  detail.data.trip = { id: 1 };
  let calls = 0;
  api.trips.share = async () => { calls++; };
  wx.showModal = options => options.success({ confirm: false });
  await detail.openPoster();
  assert.equal(calls, 0);
});
