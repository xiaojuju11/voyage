// 日期工具 —— 统一各页面里各写一遍的 pad2 / isoOf / parseISO / midnight / daysBetween
//
// 注意两点：
// 1) iOS 对 new Date('YYYY-MM-DD') 的解析不稳定（会得到 Invalid Date），
//    所以一律手动 split 出年月日再 new Date(y, m-1, d)；
// 2) daysBetween 返回「相差几天」（end - start），含头含尾的天数用 dayCount。

function pad2(n) {
  return n < 10 ? '0' + n : '' + n;
}

// Date → 'YYYY-MM-DD'
function isoOf(date) {
  return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
}

// 'YYYY-MM-DD' → 当天 00:00 的 Date；非法输入返回 null
function parseISO(str) {
  if (!str) return null;
  const p = String(str).split('-');
  if (p.length !== 3 || !p.every(part => /^\d+$/.test(part))) return null;
  const d = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
  if (d.getFullYear() !== Number(p[0]) || d.getMonth() + 1 !== Number(p[1]) || d.getDate() !== Number(p[2])) return null;
  return d;
}

// 去掉时分秒，只留当天零点
function midnight(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

// 相差天数（end - start），参数可以是 Date 或 'YYYY-MM-DD'
function daysBetween(start, end) {
  const s = typeof start === 'string' ? parseISO(start) : start;
  const e = typeof end === 'string' ? parseISO(end) : end;
  if (!s || !e) return 0;
  return Math.round((midnight(e) - midnight(s)) / 86400000);
}

// 含头含尾的天数：同一天算 1 天
function dayCount(start, end) {
  return daysBetween(start, end) + 1;
}

function todayStr() {
  return isoOf(new Date());
}

// 相对今天偏移 n 天（n 可为负），返回 Date
function offsetDay(n, base) {
  const d = base ? midnight(base instanceof Date ? base : parseISO(base)) : midnight(new Date());
  d.setDate(d.getDate() + n);
  return d;
}

// 'YYYY-MM-DD' → 'M月D日'
function dateText(str) {
  const d = parseISO(str);
  if (!d) return '';
  return (d.getMonth() + 1) + '月' + d.getDate() + '日';
}

module.exports = {
  pad2,
  isoOf,
  parseISO,
  midnight,
  daysBetween,
  dayCount,
  todayStr,
  offsetDay,
  dateText
};
