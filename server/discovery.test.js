const assert = require('node:assert/strict');
const api = require('../utils/api');
let page;
global.wx = { getStorageSync: () => 'fixture' };
global.Page = p => { page = p; };
require('../pages/favorites/favorites');
page.setData = patch => Object.assign(page.data, patch);
const rows = ['甲秀楼', '青岩古镇', '外滩', '武康路', '豫园', '城隍庙'].map((name, i) => ({
  id: i + 1, name, city: i < 2 ? '贵阳' : '上海'
}));
api.spots.list = async ({ q }) => ({ list: rows.filter(s => s.name.includes(q)) });
(async () => {
  await page.browseSpots();
  assert.deepEqual(page.data.cities, ['贵阳', '上海']);
  assert.equal(page.data.highlights.length, 2);
  assert.equal(page.data.remainingPlaces, 1);
  page.expandPlaces();
  assert.equal(page.data.discoverySpots.length, 4);
  page.filterCity({ currentTarget: { dataset: { city: '贵阳' } } });
  assert.equal(page.data.discoverySpots.length, 0);
  page.data.keyword = '外滩';
  await page.searchPlaces();
  assert.equal(page.data.highlights.length, 0);
  assert.equal(page.data.discoverySpots[0].name, '外滩');
  console.log('地点库照片、筛选、展开和无高德搜索通过');
})();
