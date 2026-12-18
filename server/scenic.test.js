'use strict';
// Node 的微信请求适配器只连接本进程的内存测试库。
const assert = require('node:assert/strict');
const { startTestServer } = require('./test-server');

(async () => {
  const url = await startTestServer();
  const fetchLocal = global.fetch;
  const app = { globalData: {} };
  const storage = new Map();
  const notices = [];
  global.getApp = () => app;
  global.wx = {
    login: ({ success }) => success({ code: 'scenic-test' }),
    getStorageSync: key => storage.get(key),
    setStorageSync: (key, value) => storage.set(key, value),
    removeStorageSync: key => storage.delete(key),
    showToast: ({ title }) => notices.push(title),
    request: async ({ url: target, method, data, header, success, fail }) => {
      const requestUrl = new URL(new URL(target).pathname, url);
      const options = { method, headers: header };
      if (method === 'GET') {
        for (const [key, value] of Object.entries(data)) {
          if (value !== undefined) requestUrl.searchParams.set(key, value);
        }
      } else options.body = JSON.stringify(data);
      try {
        const response = await fetchLocal(requestUrl, options);
        success({ statusCode: response.status, data: await response.json() });
      } catch (e) { fail({ errMsg: e.message }); }
    }
  };
  const api = require('../utils/api');
  const model = require('../pages/favorites/model');
  const cfg = require('./config');
  let page;
  global.Page = obj => { page = obj; };
  require('../pages/favorites/favorites');
  const bar = {};
  page.getTabBar = () => ({ setData: patch => Object.assign(bar, patch) });
  page.setData = patch => Object.assign(page.data, patch);
  const search = async keyword => {
    page.setKeyword({ detail: { value: keyword } });
    await page.searchPlaces();
    assert.equal(page.data.discoveryError, '');
    return page.data.discoverySpots;
  };
  const choose = index => page.joinPlace({ currentTarget: { dataset: { group: 'discoverySpots', index } } });
  const local = await search(' 杭州市 ');
  assert(local.some(s => s.name.includes('西湖') && s.rating === '4.9' && s.ratingLabel === '本地参考'));
  assert(local.some(s => s.source === 'guide' && s.rating === '' && s.name === '雷峰塔'));
  assert.equal((await search('外滩'))[0].name, '外滩');
  assert.equal((await search('未找到的城市1234')).length, 0);
  await search('杭州');
  await choose(0);
  assert.equal(page.data.trips.length, 0);
  assert.equal(bar.joinOpen, true);
  page.closeJoin();
  assert.equal(bar.joinOpen, false);
  const trip = await api.trips.create({ title: '两日游', city: '杭州', start_date: '2027-05-01', end_date: '2027-05-02' });
  const planned = await api.trips.days(trip.id);
  page.joinTarget = { tripId: trip.id, dayId: planned[1].id };
  await choose(0);
  assert.equal(page.data.selectedDayId, String(planned[1].id));
  assert.equal(page.data.days.length, 2);
  page.selectDay({ currentTarget: { dataset: { id: page.data.days[1].id } } });
  await Promise.all([page.confirmJoin(), page.confirmJoin()]);
  assert.equal(bar.joinOpen, false);
  assert(notices[0].includes('第2天'));
  const days = await api.trips.days(trip.id);
  assert.equal(days[0].items.length, 0);
  assert.equal(days[1].items.length, 1);
  assert.equal(days[1].items[0].name, local[0].name);
  await choose(0);
  assert.equal(page.data.days[1].joined, true);
  assert.equal(page.data.selectedDayId, '');
  assert(page.data.dayHint.includes('已加入'));
  page.closeJoin();
  const unknown = local.find(s => s.name === '雷峰塔');
  await model.setFavorite(unknown, true);
  assert.equal((await model.getFavorites()).spots[0].rating, '');

  // 高德测试使用固定协议响应，不需外网或私钥。
  cfg.AMAP_KEY = 'scenic-fixture';
  page.setData({ searchAvailable: true });
  let seen;
  global.fetch = async u => {
    seen = u;
    const pois = [
      { id: 'A', name: '公园', cityname: '杭州市', type: '风景名胜;公园', location: '120.4,30.2',
        photos: [{ url: 'https://example.com/photo.jpg' }], business: { rating: '4.7' } },
      { id: 'B', name: '景区', biz_ext: { rating: [] }, address: [] },
      { id: 'C', name: '园林', biz_ext: { rating: '4.1' } },
      { id: 'D', name: '公园2', business: { rating: '9' } }
    ];
    return { ok: true, json: async () => ({ status: '1', pois }) };
  };
  const live = await search('杭州');
  assert.equal(seen.searchParams.get('region'), '杭州');
  assert.equal(seen.searchParams.get('types'), '110000');
  assert.deepEqual(live.map(s => s.rating), ['4.7', '', '4.1', '']);
  assert.equal(live[0].ratingLabel, '高德评分');
  assert.equal(live[0].image, 'https://example.com/photo.jpg');
  await choose(0);
  assert.equal(page.data.selectedDayId, String(planned[1].id));
  page.selectDay({ currentTarget: { dataset: { id: String(planned[0].id) } } });
  await page.confirmJoin();
  const added = (await api.trips.days(trip.id))[0].items[0];
  assert.deepEqual([added.lat, added.lng], [30.2, 120.4]);
  global.fetch = async () => { throw Error('offline'); };
  assert((await search('成都')).some(r => r.name === '宽窄巷子'));
  assert(page.data.notice.includes('地点库'));
  global.fetch = fetchLocal;
  console.log('景点查找、评分来源与缺失、指定日期加入、防重、坐标、无高德回退通过');
})().catch(err => { console.error(err); process.exitCode = 1; });
