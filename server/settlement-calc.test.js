// 结算算法单元测试 —— 纯函数，无需启动服务
// 运行：node server/settlement-calc.test.js
const assert = require('node:assert');
const { SPLIT_TYPES, calculateSplit, settleTransfers, buildPlan } = require('./settlement-calc');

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

console.log('\n[1] 分摊：均摊到分不丢钱');
t('100 元 3 人均摊，合计仍为 100', () => {
  const r = calculateSplit(100, SPLIT_TYPES.EQUAL, [
    { user_id: 1 }, { user_id: 2 }, { user_id: 3 }
  ]);
  const sum = r.reduce((s, x) => s + Math.round(x.amount * 100), 0);
  assert.strictEqual(sum, 10000);
  assert.strictEqual(r[0].amount, 33.34);
  assert.strictEqual(r[1].amount, 33.33);
});

console.log('\n[2] 分摊：按人头跳过不计费成员');
t('share=0 的成员不参与分摊', () => {
  const r = calculateSplit(90, SPLIT_TYPES.BY_HEAD, [
    { user_id: 1, share: 1 }, { user_id: 2, share: 0 }, { user_id: 3, share: 1 }
  ]);
  assert.strictEqual(r.length, 2);
  assert.strictEqual(r[0].amount, 45);
});

console.log('\n[3] 分摊：按份额');
t('1:2:3 分 100 元 = 16.67/33.33/50', () => {
  const r = calculateSplit(100, SPLIT_TYPES.BY_SHARE, [
    { user_id: 1, share: 1 }, { user_id: 2, share: 2 }, { user_id: 3, share: 3 }
  ]);
  assert.deepStrictEqual(r.map(x => x.amount), [16.67, 33.33, 50]);
});

console.log('\n[4] 分摊：自定义金额必须与总额一致');
t('合计不符时报错', () => {
  assert.throws(() => calculateSplit(100, SPLIT_TYPES.BY_CUSTOM, [], [
    { user_id: 1, amount: 60 }, { user_id: 2, amount: 30 }
  ]), /不一致/);
});

console.log('\n[5] 结算：单人先付、两人 AB 制');
t('甲付 1945、双方各摊 950，乙应转甲 950（未分摊的 45 元归付款人）', () => {
  const expenses = [
    { id: 1, amount: 860, payer_id: 1 },
    { id: 2, amount: 720, payer_id: 1 },
    { id: 3, amount: 320, payer_id: 1 },
    { id: 4, amount: 45, payer_id: 1 }
  ];
  const splits = [
    { expense_id: 1, user_id: 1, amount: 430 }, { expense_id: 1, user_id: 2, amount: 430 },
    { expense_id: 2, user_id: 1, amount: 360 }, { expense_id: 2, user_id: 2, amount: 360 },
    { expense_id: 3, user_id: 1, amount: 160 }, { expense_id: 3, user_id: 2, amount: 160 }
  ];
  const plan = buildPlan(expenses, splits, [
    { id: 1, nickname: '林川' }, { id: 2, nickname: '旅伴' }
  ]);
  const a = plan.summary.find(x => x.user_id === 1);
  const b = plan.summary.find(x => x.user_id === 2);
  assert.strictEqual(a.net, 950);
  assert.strictEqual(b.net, -950);
  assert.strictEqual(plan.transfers.length, 1);
  assert.deepStrictEqual(plan.transfers[0], {
    from: 2, from_nickname: '旅伴', to: 1, to_nickname: '林川', amount: 950
  });
});

console.log('\n[6] 结算：多债务人多债权人');
t('每个人都被精确清零，笔数不超过 人数-1', () => {
  const start = { 1: -5000, 2: -5000, 3: 6000, 4: 4000 };
  const r = settleTransfers(start);
  assert.ok(r.length <= 3, '实际笔数 ' + r.length);
  const balance = { ...start };
  r.forEach(x => {
    balance[x.from] += Math.round(x.amount * 100); // 付出 → 欠款减少
    balance[x.to] -= Math.round(x.amount * 100);   // 收到 → 应收减少
  });
  assert.deepStrictEqual(balance, { 1: 0, 2: 0, 3: 0, 4: 0 });
  const total = r.reduce((s, x) => s + Math.round(x.amount * 100), 0);
  assert.strictEqual(total, 10000);
});

console.log('\n[7] 结算：账平后无转账');
t('收支完全相等时 transfers 为空', () => {
  const plan = buildPlan(
    [{ id: 1, amount: 100, payer_id: 1 }],
    [{ expense_id: 1, user_id: 1, amount: 100 }],
    [{ id: 1, nickname: '甲' }]
  );
  assert.strictEqual(plan.settled, true);
  assert.strictEqual(plan.transfer_count, 0);
});

console.log('\n[8] 结算：登记还款冲抵净额');
t('部分还款减扣待转金额，全额还款后账平', () => {
  const expenses = [{ id: 1, amount: 200, payer_id: 1 }];
  const splits = [
    { expense_id: 1, user_id: 1, amount: 100 },
    { expense_id: 1, user_id: 2, amount: 100 }
  ];
  const members = [{ id: 1, nickname: '林川' }, { id: 2, nickname: '旅伴' }];

  const partial = buildPlan(expenses, splits, members, [
    { from_user_id: 2, to_user_id: 1, amount: 40 }
  ]);
  assert.strictEqual(partial.total_amount, 200);
  assert.strictEqual(partial.transfers.length, 1);
  assert.strictEqual(partial.transfers[0].amount, 60);

  const full = buildPlan(expenses, splits, members, [
    { from_user_id: 2, to_user_id: 1, amount: 100 }
  ]);
  assert.strictEqual(full.settled, true);
  assert.strictEqual(full.transfer_count, 0);
});

console.log(`\n结果：通过 ${pass} 项，失败 ${fail} 项\n`);
if (fail > 0) process.exit(1);
