const mock = require('./mock.js');
const api = require('../../utils/api.js');

Page({
  data: {
    tripId: null,
    tripTitle: '当前行程',
    totalSplit: 0,
    summary: [],
    details: [],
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

  async resolveTrip() {
    const app = getApp();
    let tid = this.data.tripId || (app && app.globalData ? app.globalData.currentTripId : null);
    let title = '当前行程';
    const trips = await api.trips.list();
    if (Array.isArray(trips) && trips.length) {
      const target = (tid && trips.find(t => String(t.id) === String(tid))) || trips[0];
      tid = target.id;
      title = target.title || target.city || '当前行程';
      if (app && app.globalData) app.globalData.currentTripId = tid;
    }
    return { tid, title };
  },

  async loadSettlement() {
    this.setData({ loading: true });
    try {
      const { tid, title } = await this.resolveTrip();
      if (!tid) throw new Error('暂无行程');

      const res = await api.finance.settlement(tid);
      const summary = (res.summary || []).map(s => ({
        user_id: s.user_id,
        nickname: s.nickname || '成员',
        initial: (s.nickname || '友').slice(0, 1),
        total: Number(s.total || 0)
      }));

      const details = (res.details || []).map((d, idx) => ({
        id: idx + 1,
        nickname: d.nickname || '成员',
        category: d.category || '消费',
        note: d.note || d.category || '消费',
        amount: Number(d.amount || 0),
        share: Number(d.share || 0)
      }));

      const totalSplit = summary.reduce((sum, item) => sum + item.total, 0);

      this.setData({
        tripId: tid,
        tripTitle: title,
        totalSplit,
        summary,
        details,
        loading: false,
        offline: false
      });
    } catch (err) {
      this.setData({
        tripTitle: '贵阳两日游（示例）',
        totalSplit: mock.myReceive,
        summary: [
          { user_id: 1, nickname: '阿宁', initial: '阿', total: 55 },
          { user_id: 2, nickname: '小周', initial: '小', total: 100 }
        ],
        details: mock.transferList.map(t => ({
          id: t.id,
          nickname: `${t.from} → ${t.to}`,
          category: '分摊',
          note: '示例转账',
          amount: t.money,
          share: t.money
        })),
        loading: false,
        offline: true
      });
    }
  }
});
