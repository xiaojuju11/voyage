// 账本按天分组单测 —— 运行：node server/ledger.test.js
const assert = require('node:assert');
const { groupByDay, NO_DATE } = require('../utils/ledger');

let pass = 0;
let fail = 0;
function t(name, fn) {
  try {
    fn();
    pass += 1;
    console.log('  ✓', name);
  } catch (err) {
    fail += 1;
    console.log('  ✗', name, '→', err.message);
  }
}

const list = [
  { id: 1, money: 100, spent_on: '2026-07-24' },
  { id: 2, money: 50.5, spent_on: '2026-07-24' },
  { id: 3, money: 200, spent_on: '2026-07-26' },
  { id: 4, money: 30, spent_on: '' }
];

console.log('\n[1] 按日期聚合并倒序');
t('三天各成一组，最近的日期在最前', () => {
  const g = groupByDay(list);
  assert.strictEqual(g.length, 3);
  assert.strictEqual(g[0].date, '2026-07-26');
  assert.strictEqual(g[1].date, '2026-07-24');
  assert.strictEqual(g[2].date, NO_DATE);
});

console.log('\n[2] 当日合计与笔数');
t('7月24日两笔合计 150.5', () => {
  const g = groupByDay(list).find(x => x.date === '2026-07-24');
  assert.strictEqual(g.total, 150.5);
  assert.strictEqual(g.count, 2);
  assert.strictEqual(g.items.length, 2);
});

console.log('\n[3] 占比条');
t('最大的一天 100%，最小 8% 起', () => {
  const g = groupByDay(list);
  assert.strictEqual(g.find(x => x.date === '2026-07-26').pct, 100);
  g.forEach(x => assert.ok(x.pct >= 8 && x.pct <= 100, 'pct=' + x.pct));
});

console.log('\n[4] 中文日期标签');
t('标签含月日与星期', () => {
  const g = groupByDay([{ id: 1, money: 10, spent_on: '2026-07-24' }])[0];
  assert.strictEqual(g.label, '7月24日 · 周五');
});

console.log('\n[5] 边界');
t('空列表返回空数组，缺金额按 0 计', () => {
  assert.deepStrictEqual(groupByDay([]), []);
  const g = groupByDay([{ id: 1, spent_on: '2026-01-01' }])[0];
  assert.strictEqual(g.total, 0);
});

console.log(`\n结果：通过 ${pass} 项，失败 ${fail} 项\n`);
if (fail > 0) process.exit(1);
