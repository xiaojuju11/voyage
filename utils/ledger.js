// 账本分组工具 —— 纯函数，无 wx 依赖，可单测
//
// 借鉴开源项目 FightingHao/travelbook 的「账本日历」分组思路：
// 把流水按 spent_on 聚成 [{ date, label, total, count, items, pct }]，
// 组头显示「日期 + 当日合计 + 占比条」，比平铺列表更容易看出哪天花超了。
// 原项目是在页面里边读边算，这里抽成独立模块并补了排序与占比。

const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const NO_DATE = '未记录日期';

function parseDay(str) {
  const p = String(str || '').split('-');
  if (p.length < 3) return null;
  const d = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
  return isNaN(d.getTime()) ? null : d;
}

// list: [{ id, money, spent_on, ... }]
function groupByDay(list) {
  const map = {};
  const keys = [];

  (list || []).forEach(b => {
    const key = b.spent_on || NO_DATE;
    if (!map[key]) {
      map[key] = { date: key, items: [], total: 0, count: 0 };
      keys.push(key);
    }
    map[key].items.push(b);
    map[key].total = Math.round((map[key].total + Number(b.money || 0)) * 100) / 100;
    map[key].count += 1;
  });

  // 日期倒序（最近的在最上面），无日期的固定沉底
  keys.sort((a, b) => {
    if (a === NO_DATE) return 1;
    if (b === NO_DATE) return -1;
    return a < b ? 1 : -1;
  });

  const max = keys.reduce((m, k) => Math.max(m, map[k].total), 0) || 1;
  return keys.map(key => {
    const g = map[key];
    const d = parseDay(g.date);
    return {
      date: g.date,
      label: d ? (d.getMonth() + 1) + '月' + d.getDate() + '日 · ' + WEEK[d.getDay()] : g.date,
      total: g.total,
      count: g.count,
      items: g.items,
      // 占比条最小 8%，避免金额很小的天看不见
      pct: Math.max(8, Math.round((g.total / max) * 100))
    };
  });
}

module.exports = { groupByDay, parseDay, WEEK, NO_DATE };
