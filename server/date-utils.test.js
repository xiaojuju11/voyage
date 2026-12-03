// 日期工具单测 —— 运行：node server/date-utils.test.js
const assert = require('node:assert');
const {
  pad2, isoOf, parseISO, midnight, daysBetween, dayCount, offsetDay, dateText, todayStr
} = require('../utils/date');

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

console.log('\n[1] 格式化与解析');
t('isoOf 补零到两位', () => {
  assert.strictEqual(isoOf(new Date(2026, 0, 5)), '2026-01-05');
  assert.strictEqual(pad2(9), '09');
});
t('parseISO 按本地时区拆年月日，不受 UTC 影响', () => {
  const d = parseISO('2026-07-24');
  assert.strictEqual(d.getFullYear(), 2026);
  assert.strictEqual(d.getMonth(), 6);
  assert.strictEqual(d.getDate(), 24);
});
t('parseISO 非法输入返回 null', () => {
  assert.strictEqual(parseISO(''), null);
  assert.strictEqual(parseISO(null), null);
  assert.strictEqual(parseISO('2026-13-45x'), null);
});

console.log('\n[2] 天数计算');
t('daysBetween 是差值（end - start）', () => {
  assert.strictEqual(daysBetween('2026-07-24', '2026-07-26'), 2);
  assert.strictEqual(daysBetween(new Date(2026, 6, 24), new Date(2026, 6, 26)), 2);
});
t('dayCount 含头含尾，同一天算 1 天', () => {
  assert.strictEqual(dayCount('2026-07-24', '2026-07-24'), 1);
  assert.strictEqual(dayCount('2026-07-24', '2026-07-26'), 3);
});
t('跨月跨年不出错', () => {
  assert.strictEqual(dayCount('2026-12-30', '2027-01-02'), 4);
});
t('闰年 2 月 29 日算 1 天', () => {
  assert.strictEqual(dayCount('2024-02-28', '2024-03-01'), 3);
});

console.log('\n[3] 偏移与文案');
t('offsetDay 基于今天偏移且归零时分秒', () => {
  const base = new Date(2026, 6, 24, 18, 30, 15);
  const d = offsetDay(3, base);
  assert.strictEqual(isoOf(d), '2026-07-27');
  assert.strictEqual(d.getHours(), 0);
  assert.strictEqual(offsetDay(-1, base).getDate(), 23);
});
t('dateText 输出「M月D日」', () => {
  assert.strictEqual(dateText('2026-07-24'), '7月24日');
  assert.strictEqual(dateText(''), '');
});
t('todayStr 是合法的 YYYY-MM-DD', () => {
  assert.match(todayStr(), /^\d{4}-\d{2}-\d{2}$/);
  assert.strictEqual(todayStr(), isoOf(new Date()));
});

console.log('\n[4] midnight');
t('midnight 抹掉时分秒', () => {
  const d = midnight(new Date(2026, 6, 24, 23, 59, 59));
  assert.strictEqual(isoOf(d), '2026-07-24');
  assert.strictEqual(d.getHours(), 0);
});

console.log(`\n结果：通过 ${pass} 项，失败 ${fail} 项\n`);
if (fail > 0) process.exit(1);
