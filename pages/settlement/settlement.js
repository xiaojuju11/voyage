const mock = require('./mock.js');
const api = require('../../utils/api.js');
const { resolveCurrentTrip } = require('../../utils/trip.js');

function money(v) {
  return Math.round(Number(v || 0) * 100) / 100;
}

// 净额 → 展示文案：正数应收、负数应付、0 已结清
function netLabel(net) {
  const n = money(net);
  if (n > 0) return { net: n, netText: '应收 ¥' + n, netClass: 'in' };
  if (n < 0) return { net: n, netText: '应付 ¥' + Math.abs(n), netClass: 'out' };
  return { net: 0, netText: '已结清', netClass: 'even' };
}

Page({
  data: {
    tripId: null,
    tripTitle: '当前行程',
    totalSplit: 0,
    summary: [],
    details: [],
    transfers: [],
    settled: false,
    transferCount: 0,
    loading: true,
    offline: false
  },

  onLoad(options) {
    if (options && options.tripId) {
      this.setData({ tripId: options.tripId });
    }
  },

  onShow() {
    this.loadSettlement();
  },

  retry() {
    this.setData({ offline: false });
    this.loadSettlement();
  },

  async loadSettlement() {
    this.setData({ loading: true });
    try {
      const { tid, title } = await resolveCurrentTrip(this.data.tripId);
      if (!tid) throw new Error('暂无行程');

      // 两个接口并行：明细汇总 + 结算方案（谁转给谁）。
      // 方案失败不影响页面主体，最多是不显示转账卡片。
      const [res, plan] = await Promise.all([
        api.finance.settlement(tid),
        api.finance.settlementPlan(tid).catch(() => null)
      ]);

      const summary = plan && plan.summary && plan.summary.length
        ? plan.summary.map(s => Object.assign({
            user_id: s.user_id,
            nickname: s.nickname || '成员',
            initial: (s.nickname || '友').slice(0, 1),
            total: money(s.share),
            paid: money(s.paid)
          }, netLabel(s.net)))
        : (res.summary || []).map(s => Object.assign({
            user_id: s.user_id,
            nickname: s.nickname || '成员',
            initial: (s.nickname || '友').slice(0, 1),
            total: money(s.total),
            paid: null
          }, netLabel(0)));

      const details = (res.details || []).map((d, idx) => ({
        id: idx + 1,
        nickname: d.nickname || '成员',
        category: d.category || '消费',
        note: d.note || d.category || '消费',
        amount: money(d.amount),
        share: money(d.share)
      }));

      const transfers = ((plan && plan.transfers) || []).map(t => ({
        from_nickname: t.from_nickname,
        to_nickname: t.to_nickname,
        amount: money(t.amount),
        from_initial: (t.from_nickname || '友').slice(0, 1),
        to_initial: (t.to_nickname || '友').slice(0, 1)
      }));
      const totalSplit = plan && plan.total_amount != null
        ? money(plan.total_amount)
        : summary.reduce((sum, item) => sum + item.total, 0);

      this.setData({
        tripId: tid,
        tripTitle: title,
        totalSplit,
        summary,
        details,
        transfers,
        transferCount: transfers.length,
        settled: !!(plan && plan.settled),
        loading: false,
        offline: false
      });
    } catch (err) {
      this.setData({
        tripTitle: '贵阳两日游（示例）',
        totalSplit: mock.myReceive,
        summary: [
          { user_id: 1, nickname: '阿宁', initial: '阿', total: 55, net: 55, netText: '应收 ¥55', netClass: 'in' },
          { user_id: 2, nickname: '小周', initial: '小', total: 100, net: -100, netText: '应付 ¥100', netClass: 'out' }
        ],
        details: mock.transferList.map(t => ({
          id: t.id,
          nickname: `${t.from} → ${t.to}`,
          category: '分摊',
          note: '示例转账',
          amount: money(t.money),
          share: money(t.money)
        })),
        transfers: mock.transferList.map(t => ({
          from_nickname: t.from,
          to_nickname: t.to,
          amount: money(t.money),
          from_initial: t.from.slice(0, 1),
          to_initial: t.to.slice(0, 1)
        })),
        transferCount: mock.transferList.length,
        settled: false,
        loading: false,
        offline: true
      });
    }
  }
});
