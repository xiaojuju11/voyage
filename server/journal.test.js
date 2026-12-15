const assert = require('node:assert/strict');
const { normalizeTrips } = require('../pages/trips/model');
const { coverForCity } = require('../utils/covers');
let page;
global.Page = value => { page = value; };
require('../pages/trips/trips');
const trips = normalizeTrips(['2099-04-12', '2000-01-01', '2099-03-01', '2001-01-01'].map((date, id) => ({
  id: id + 1, city: '成都', start_date: date, end_date: date
})));
assert.equal(page.buildListPatch(trips).heroTrip.id, '3');
assert.equal(page.buildFilterPatch('done').heroTrip.id, '4');
assert.equal(page.buildFilterPatch('ongoing').hasFiltered, false);
assert.equal(trips[0].cover, coverForCity('成都市'));
assert.equal(normalizeTrips([{ cover: 'custom' }])[0].cover, 'custom');
console.log('行程排序、状态筛选与自定义封面通过');
