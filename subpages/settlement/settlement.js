const api = require('../../utils/api.js');
const nav = require('../../utils/nav.js');
const { resolveCurrentTrip } = require('../../utils/trip.js');
const THEME = require('../../utils/theme.js');

const CACHE_PREFIX = 'voyage.settlement.cache.';

function readSettlementCache(tid) {
  if (!tid) return null;
  try {
    const raw = wx.getStorageSync(CACHE_PREFIX + tid);
    return raw && typeof raw === 'object' ? raw : null;
  } catch (e) {
    return null;
  }
}

function writeSettlementCache(tid, state) {
  if (!tid || !state) return;
  try {
    wx.setStorageSync(CACHE_PREFIX + tid, state);
  } catch (e) {}
}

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
    noTrip: false,
    totalSplit: 0,
    summary: [],
    details: [],
    transfers: [],
    payments: [],
    settled: false,
    transferCount: 0,
    loading: true,
    offline: false
  },

  onLoad(options) {
    const app = getApp();
    const tid = (options && options.tripId) || (app && app.globalData && app.globalData.currentTripId) || null;
    const cached = tid ? readSettlementCache(tid) : null;
    if (cached) {
      this.setData(Object.assign({ tripId: tid, noTrip: false, loading: false }, cached));
    } else if (options && options.tripId) {
      this.setData({ tripId: options.tripId });
    }
  },

  onShow() {
    this.loadSettlement();
  },

  goCreate() {
    nav.navigateTo({ url: '/subpages/trip-edit/trip-edit' });
  },

  goExpenseEdit() {
    if (!this.data.tripId) {
      this.goCreate();
      return;
    }
    nav.navigateTo({ url: '/subpages/expense-edit/expense-edit?tripId=' + encodeURIComponent(this.data.tripId) });
  },

  retry() {
    api.clearCache();
    this.setData({ offline: false });
    this.loadSettlement();
  },

  applyPlanState(tid, title, res, plan) {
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
      from: t.from,
      to: t.to,
      from_nickname: t.from_nickname,
      to_nickname: t.to_nickname,
      amount: money(t.amount),
      from_initial: (t.from_nickname || '友').slice(0, 1),
      to_initial: (t.to_nickname || '友').slice(0, 1)
    }));

    const payments = ((plan && plan.payments) || []).map(p => ({
      id: p.id,
      from_nickname: p.from_nickname,
      to_nickname: p.to_nickname,
      amount: money(p.amount),
      note: p.note || ''
    }));

    const totalSplit = plan && plan.total_amount != null
      ? money(plan.total_amount)
      : summary.reduce((sum, item) => sum + item.total, 0);

    this.lastRes = res;
    this.loadedOnce = true;
    const state = {
      tripId: tid,
      tripTitle: title,
      totalSplit,
      summary,
      details,
      transfers,
      payments,
      transferCount: transfers.length,
      settled: !!(plan && plan.settled)
    };
    writeSettlementCache(tid, state);
    this.setData({
      ...state,
      noTrip: false,
      loading: false,
      offline: false
    });
  },

  markPaid(e) {
    if (this.data.offline || !this.data.tripId || this.paying) {
      if (this.data.offline) wx.showToast({ title: '离线状态下不可操作，请先连接后端', icon: 'none' });
      return;
    }
    const idx = Number(e.currentTarget.dataset.index);
    const tr = this.data.transfers[idx];
    if (!tr || !tr.from || !tr.to) return;

    wx.showModal({
      title: '确认已还款',
      content: `登记「${tr.from_nickname} 转给 ${tr.to_nickname}」已转账 ¥${tr.amount}？`,
      confirmColor: THEME.BRAND,
      success: (res) => {
        if (!res.confirm) return;
        this.paying = true;
        api.finance.paySettlement(this.data.tripId, {
          from_user_id: tr.from,
          to_user_id: tr.to,
          amount: tr.amount
        })
          .then((plan) => {
            this.applyPlanState(this.data.tripId, this.data.tripTitle, this.lastRes || { summary: [], details: [] }, plan);
            wx.showToast({ title: '已登记还款', icon: 'success' });
          })
          .catch((err) => {
            wx.showToast({ title: (err && err.message) || '登记失败', icon: 'none' });
          })
          .then(() => { this.paying = false; });
      }
    });
  },

  undoPayment(e) {
    if (this.data.offline || !this.data.tripId || this.paying) return;
    const pid = e.currentTarget.dataset.id;
    if (!pid) return;
    wx.showModal({
      title: '撤销还款记录',
      content: '撤销后该笔转账将重新计入待结算方案，确认撤销？',
      confirmColor: THEME.DANGER,
      success: (res) => {
        if (!res.confirm) return;
        this.paying = true;
        api.finance.removeSettlementPayment(this.data.tripId, pid)
          .then((plan) => {
            this.applyPlanState(this.data.tripId, this.data.tripTitle, this.lastRes || { summary: [], details: [] }, plan);
            wx.showToast({ title: '已撤销', icon: 'none' });
          })
          .catch((err) => {
            wx.showToast({ title: (err && err.message) || '撤销失败', icon: 'none' });
          })
          .then(() => { this.paying = false; });
      }
    });
  },

  copySummary() {
    const lines = [`【${this.data.tripTitle}】费用结算方案（总消费 ¥${this.data.totalSplit}）`];
    if (this.data.settled) {
      lines.push('全员已账平，无需转账');
    } else if (this.data.transfers.length) {
      lines.push(`共 ${this.data.transfers.length} 笔转账：`);
      this.data.transfers.forEach((t, i) => {
        lines.push(`${i + 1}. ${t.from_nickname} 转给 ${t.to_nickname}：¥${t.amount}`);
      });
    } else {
      lines.push('暂无需要结算的转账');
    }
    wx.setClipboardData({
      data: lines.join('\n'),
      success: () => wx.showToast({ title: '已复制结算清单', icon: 'success' })
    });
  },

  async loadSettlement() {
    if (!this.loadedOnce && !this.data.summary.length && !this.data.details.length) {
      this.setData({ loading: true });
    }
    try {
      const { tid, title } = await resolveCurrentTrip(this.data.tripId);
      if (!tid) {
        this.setData({
          tripId: null,
          tripTitle: '暂无行程',
          noTrip: true,
          totalSplit: 0,
          summary: [],
          details: [],
          transfers: [],
          payments: [],
          transferCount: 0,
          settled: false,
          loading: false,
          offline: false
        });
        return;
      }

      const [res, plan] = await Promise.all([
        api.finance.settlement(tid),
        api.finance.settlementPlan(tid).catch(() => null)
      ]);
      this.applyPlanState(tid, title, res, plan);
    } catch (err) {
      if (err && err.status === 404) {
        this.setData({
          tripId: null,
          tripTitle: '暂无行程',
          noTrip: true,
          totalSplit: 0,
          summary: [],
          details: [],
          transfers: [],
          payments: [],
          transferCount: 0,
          settled: false,
          loading: false,
          offline: false
        });
        return;
      }
      const app = getApp();
      const tid = this.data.tripId || (app && app.globalData && app.globalData.currentTripId);
      const cached = readSettlementCache(tid);
      if (cached) {
        this.setData({
          ...cached,
          noTrip: false,
          loading: false,
          offline: true
        });
        return;
      }
      this.setData({
        tripTitle: '暂未同步行程',
        noTrip: false,
        totalSplit: 0,
        summary: [],
        details: [],
        transfers: [],
        payments: [],
        transferCount: 0,
        settled: false,
        loading: false,
        offline: true
      });
    }
  }
});
