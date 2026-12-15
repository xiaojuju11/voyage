const assert = require('node:assert/strict');
const api = require('../utils/api');
let page;
global.Page = p => { page = p; };
global.wx = { pageScrollTo() {}, showToast() {} };
require('../subpages/ai-plan/ai-plan');
page.setData = patch => Object.assign(page.data, patch);
api.planner.cities = async () => ({ cities: ['成都', '贵阳'] });
api.trips.list = async () => [1, 2].map(id => ({
  id, city: id === 1 ? '成都' : '贵阳', start_date: '2027-01-01', end_date: '2027-01-03'
}));
let calls = 0;
api.planner.generate = async id => {
  calls++;
  assert.equal(id, '2');
  return { days: [{ date: '2027-01-01', items: [{ name: '甲秀楼' }] }] };
};
(async () => {
  page.onLoad({ tripId: '99' });
  await page.optionsPromise;
  assert.equal(page.data.tripId, null);
  await page.generate();
  assert.equal(calls, 0);
  await Promise.all([page.loadTrip(1), page.loadTrip(2)]);
  assert.equal(page.data.city, '贵阳');
  page.onPref({ detail: { value: '美食优先' } });
  await page.generate();
  assert.equal(page.data.generated, true);
  assert.equal(page.data.itemCount, 1);
  api.planner.generate = async () => { throw new Error('服务繁忙'); };
  await page.generate();
  assert.equal(page.data.error, '服务繁忙');
  assert.equal(page.data.generated, true);
  assert.equal(page.data.plan[0].items[0].name, '甲秀楼');
  page.reset();
  assert.equal(page.data.preferences, '美食优先');
  assert.equal(page.data.plan.length, 0);
  assert.equal(page.data.error, '');
  console.log('目标行程校验、重新生成失败保留草稿、返回修改通过');
})();
