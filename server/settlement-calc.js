// 分摊与结算计算 —— 纯函数、零依赖，可同时被后端接口与小程序端复用
//
// 算法来源（2026-12 检索 GitHub 开源项目后借鉴）：
//   maverikhe-cpu/travel-expense-split —— server/services/splitService.js
//                                         server/services/settlementService.js
//   思路：多种分摊方式（均摊/按人头/按份额/自定义）+ 贪心法求「最少转账笔数」。
//   本文件按 Voyage 的 expenses / expense_splits 数据结构重写，未逐字复制：
//     1) 全部改用「分」整数运算，规避 0.1+0.2 类浮点误差；
//     2) 未分摊完的余额默认归付款人，保证「已付 = 应分摊」账平；
//     3) 补齐最大余额法分配余数，任意金额都能精确到分。
//
// 对外接口：
//   SPLIT_TYPES                                  分摊方式常量
//   calculateSplit(total, type, members, custom) 计算一笔账目的分摊明细
//   settleTransfers(netMap)                      由净额表求最少转账方案
//   buildPlan(expenses, splits, members)         由账目+分摊明细生成完整结算方案

const SPLIT_TYPES = {
  EQUAL: 'equal',       // 均摊：所有参与人平分
  BY_HEAD: 'by_head',   // 按人头：share=0 的人不参与
  BY_SHARE: 'by_share', // 按份额：按 share 权重分配
  BY_CUSTOM: 'by_custom' // 自定义：每人金额由调用方给定
};

const toCents = v => Math.round(Number(v || 0) * 100);
const fromCents = c => Math.round(c) / 100;

// 均摊：先按分取整，余下的几分钱依次给前几个人，保证相加刚好等于总额
function splitEqual(totalCents, participants) {
  const n = participants.length;
  if (!n) throw new Error('参与成员不能为空');
  const base = Math.floor(totalCents / n);
  let remainder = totalCents - base * n;
  return participants.map((p, i) => {
    const extra = i < remainder ? 1 : 0;
    return { user_id: p.user_id, amount: fromCents(base + extra) };
  });
}

// 按份额：最大余额法，避免四舍五入后总额对不上
function splitByShare(totalCents, participants) {
  const weights = participants.map(p => Number(p.share) || 0);
  const totalWeight = weights.reduce((s, w) => s + w, 0);
  if (totalWeight <= 0) throw new Error('总份额必须大于 0');

  const raw = weights.map(w => (totalCents * w) / totalWeight);
  const floors = raw.map(v => Math.floor(v));
  let left = totalCents - floors.reduce((s, v) => s + v, 0);

  // 按小数部分从大到小补分
  const order = raw
    .map((v, i) => ({ i, frac: v - floors[i] }))
    .sort((a, b) => b.frac - a.frac);
  for (let k = 0; k < order.length && left > 0; k += 1) {
    floors[order[k].i] += 1;
    left -= 1;
  }
  return participants.map((p, i) => ({ user_id: p.user_id, amount: fromCents(floors[i]) }));
}

function calculateSplit(totalAmount, splitType, participants, customAmounts) {
  const totalCents = toCents(totalAmount);
  if (totalCents <= 0) throw new Error('金额必须大于 0');
  const list = Array.isArray(participants) ? participants : [];

  switch (splitType) {
    case SPLIT_TYPES.EQUAL:
      return splitEqual(totalCents, list);

    case SPLIT_TYPES.BY_HEAD: {
      const paying = list.filter(p => Number(p.share) !== 0);
      if (!paying.length) throw new Error('没有需要分摊的成员');
      return splitEqual(totalCents, paying);
    }

    case SPLIT_TYPES.BY_SHARE:
      return splitByShare(totalCents, list);

    case SPLIT_TYPES.BY_CUSTOM: {
      const custom = Array.isArray(customAmounts) ? customAmounts : [];
      if (!custom.length) throw new Error('自定义金额不能为空');
      const sum = custom.reduce((s, c) => s + toCents(c.amount), 0);
      if (sum !== totalCents) {
        throw new Error('自定义金额合计 ' + fromCents(sum) + ' 与总额 ' + fromCents(totalCents) + ' 不一致');
      }
      return custom.map(c => ({ user_id: c.user_id, amount: fromCents(toCents(c.amount)) }));
    }

    default:
      throw new Error('不支持的分摊方式：' + splitType);
  }
}

// 贪心结算：债权人/债务人分别按金额降序，每次让最大的债务人还给最大的债权人。
// 贪心解保证笔数 <= 人数-1，且在实践中已足够接近最优（最少转账是 NP 难问题）。
function settleTransfers(netMap) {
  const creditors = [];
  const debtors = [];
  Object.keys(netMap).forEach(uid => {
    const c = netMap[uid];
    if (c > 0) creditors.push({ uid, c });
    else if (c < 0) debtors.push({ uid, c: -c });
  });
  creditors.sort((a, b) => b.c - a.c);
  debtors.sort((a, b) => b.c - a.c);

  const out = [];
  let i = 0;
  let j = 0;
  while (i < creditors.length && j < debtors.length) {
    const pay = Math.min(creditors[i].c, debtors[j].c);
    if (pay > 0) {
      out.push({ from: debtors[j].uid, to: creditors[i].uid, amount: fromCents(pay) });
      creditors[i].c -= pay;
      debtors[j].c -= pay;
    }
    if (creditors[i].c === 0) i += 1;
    if (debtors[j].c === 0) j += 1;
  }
  return out;
}

// 由账目、分摊明细与已登记还款生成结算方案
// expenses: [{ id, amount, payer_id }]
// splits:   [{ expense_id, user_id, amount }]
// members:  [{ id, nickname }]
// payments: [{ id, from_user_id, to_user_id, amount }]（可选：已线下转账的还款记录）
function buildPlan(expenses, splits, members, payments) {
  const paid = {};      // 每人实付消费（分）
  const share = {};     // 每人应分摊消费（分）
  const repaidOut = {}; // 已还出（分）
  const repaidIn = {};  // 已收回（分）
  const add = (map, key, cents) => {
    map[key] = (map[key] || 0) + cents;
  };

  const splitsByExpense = {};
  (splits || []).forEach(s => {
    const key = String(s.expense_id);
    if (!splitsByExpense[key]) splitsByExpense[key] = [];
    splitsByExpense[key].push(s);
  });

  let totalCents = 0;
  (expenses || []).forEach(e => {
    const amount = toCents(e.amount);
    totalCents += amount;

    const payerKey = e.payer_id == null ? null : String(e.payer_id);
    if (payerKey !== null) add(paid, payerKey, amount);

    let allocated = 0;
    (splitsByExpense[String(e.id)] || []).forEach(s => {
      const c = toCents(s.amount);
      allocated += c;
      add(share, String(s.user_id), c);
    });

    // 没分摊完的余额归付款人自己承担，保证「实付」与「应分摊」总额一致
    if (payerKey !== null && amount > allocated) {
      add(share, payerKey, amount - allocated);
    }
  });

  (payments || []).forEach(p => {
    const c = toCents(p.amount);
    if (c <= 0 || p.from_user_id == null || p.to_user_id == null) return;
    add(repaidOut, String(p.from_user_id), c);
    add(repaidIn, String(p.to_user_id), c);
  });

  const nameMap = {};
  (members || []).forEach(m => {
    nameMap[String(m.id)] = m.nickname || ('成员' + m.id);
  });

  const ids = new Set([
    ...Object.keys(paid), ...Object.keys(share),
    ...Object.keys(repaidOut), ...Object.keys(repaidIn)
  ]);
  const netMap = {};
  const summary = [];
  ids.forEach(uid => {
    const net = (paid[uid] || 0) - (share[uid] || 0) + (repaidOut[uid] || 0) - (repaidIn[uid] || 0);
    netMap[uid] = net;
    summary.push({
      user_id: Number(uid),
      nickname: nameMap[uid] || ('成员' + uid),
      paid: fromCents(paid[uid] || 0),
      share: fromCents(share[uid] || 0),
      net: fromCents(net)          // 正数=应收，负数=应付
    });
  });
  summary.sort((a, b) => b.net - a.net);

  const transfers = settleTransfers(netMap).map(t => ({
    from: Number(t.from),
    from_nickname: nameMap[t.from] || ('成员' + t.from),
    to: Number(t.to),
    to_nickname: nameMap[t.to] || ('成员' + t.to),
    amount: t.amount
  }));

  return {
    total_amount: fromCents(totalCents),
    summary,
    transfers,
    transfer_count: transfers.length,
    settled: transfers.length === 0
  };
}

module.exports = {
  SPLIT_TYPES,
  calculateSplit,
  settleTransfers,
  buildPlan
};
