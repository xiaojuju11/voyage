const assert = require('node:assert/strict');
const model = require('../pages/favorites/model');
const api = require('../utils/api');
const app = { globalData: {} };
global.getApp = () => app;
let opened;
global.wx = {
  navigateTo: options => { opened = options; },
  showLoading() {}, hideLoading() {}, showToast() {}, navigateBack() {}, removeStorageSync() {}
};

function load(path) {
  let page;
  global.Page = p => { page = p; };
  require(path);
  page.setData = patch => Object.assign(page.data, patch);
  return page;
}

(async () => {
  const home = load('../pages/index/index');
  const spot = { city: '贵阳', name: '青岩古镇', id: '1', image: 'photo' };
  model.listSpots = async () => ({ spots: [{ id: 2 }, spot] });
  home.activeRequest = {};
  await home.loadFeatured({});
  assert.equal(home.data.featured.length, 0);
  await home.loadFeatured(home.activeRequest);
  assert.equal(home.data.featured.length, 1);

  const detail = load('../subpages/spot-detail/spot-detail');
  detail.data.spot = spot;
  detail.createTrip();
  assert.equal(detail.resumeJoin, undefined);
  const edit = load('../subpages/trip-edit/trip-edit');
  api.amap.config = async () => ({ configured: false });
  edit.onLoad({ city: opened.url.split('city=')[1] });
  assert.equal(edit.data.form.dest, '贵阳');
  edit.getOpenerEventChannel = () => ({ emit: name => opened.events[name]() });
  let saves = 0;
  api.trips.create = async () => { saves++; return { id: 88 }; };
  edit.submit();
  await new Promise(resolve => setImmediate(resolve));
  edit.submit();
  assert.equal(saves, 1);
  assert.equal(detail.resumeJoin, true);
  detail.loadSpot = async () => {};
  model.getTripChoices = async () => ({ trips: [
    { id: '12', days: [] }, { id: '88', days: [{ id: 'd1' }] }
  ] });
  detail.onShow();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(detail.data.joinVisible, true);
  assert.equal(detail.data.tripIndex, 1);
  assert.equal(detail.data.selectedDayId, 'd1');
  console.log('首页灵感、目的地预填、重复保存拦截、返回选择日期通过');
})();
