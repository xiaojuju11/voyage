const mock = require('./mock.js');
const api = require('../../utils/api.js');
const { groupByDay } = require('../../utils/ledger.js');
const { resolveCurrentTrip } = require('../../utils/trip.js');

const CAT_ICONS = {
  '餐饮': '🍜',
  '交通': '🚗',
  '住宿': '🏨',
  '门票': '🎫',
  '其他': '🧾'
};

// 记账明细分页：首屏 20 条，点「加载更多」再取下一页
const PAGE_SIZE = 20;

// 后端接口统一返回 { list, total, hasMore }，这里兼容旧版直接给数组
function toPage(res) {
  if (Array.isArray(res)) return { list: res, total: res.length, hasMore: false };
  const r = res || {};
  return { list: Array.isArray(r.list) ? r.list : [], total: Number(r.total || 0), hasMore: !!r.hasMore };
}

function toBill(e) {
  return {
    id: e.id,
    name: e.note || e.category || '消费',
    category: e.category || '其他',
    icon: CAT_ICONS[e.category] || '🧾',
    payer: e.payer || '我',
    spent_on: e.spent_on || '',
    money: Number(e.amount || 0)
  };
}


Page({
  data: {
    tripTitle: '当前行程',
    tripId: null,
    budget: 0,
    spent: 0,
    remaining: 0,
    progressPct: 0,
    overBudget: false,
    categories: [],
    billList: [],
    billCount: 0,
    billTotal: 0,
    hasMore: false,
    loadingMore: false,
    viewMode: 'list',   // list 平铺 / day 按天分组
    dayGroups: [],
    loading: true,
    offline: false
  },

  switchView(e) {
    const mode = e.currentTarget.dataset.mode;
    if (mode && mode !== this.data.viewMode) this.setData({ viewMode: mode });
  },

  goExpenseEdit() {
    const q = this.data.tripId ? '?tripId=' + this.data.tripId : '';
    wx.navigateTo({ url: '/pages/expense-edit/expense-edit' + q });
  },

  goSettlement() {
    const q = this.data.tripId ? '?tripId=' + this.data.tripId : '';
    wx.navigateTo({ url: '/pages/settlement/settlement' + q });
  },

  // 点击账目进入编辑（金额/分摊/日期可改，也可删除）。离线示例数据没有真实 id，拦截并提示。
  editBill(e) {
    if (this.data.offline) {
      wx.showToast({ title: '示例数据不可编辑，连接后端后可操作', icon: 'none' });
      return;
    }
    const id = e.currentTarget.dataset.id;
    if (!id) return;
    const q = '?expenseId=' + encodeURIComponent(id)
      + (this.data.tripId ? '&tripId=' + this.data.tripId : '');
    wx.navigateTo({ url: '/pages/expense-edit/expense-edit' + q });
  },

  onLoad(options) {
    if (options && options.tripId) {
      this.setData({ tripId: options.tripId });
    }
  },

  onShow() {
    this.loadBudgetData();
  },

  goSetBudget() {
    if (this.data.offline || !this.data.tripId) return;
    wx.navigateTo({ url: '/pages/trip-edit/trip-edit?tripId=' + encodeURIComponent(this.data.tripId) });
  },

  retry() {
    this.setData({ offline: false });
    this.loadBudgetData();
  },

  // 追加下一页账目：offset 用「已加载条数」，追加后按天视图要重新分组
  async loadMoreBills() {
    if (this.data.loadingMore || !this.data.hasMore || !this.data.tripId) return;
    this.setData({ loadingMore: true });
    try {
      const res = await api.finance.expenses(this.data.tripId, {
        limit: PAGE_SIZE,
        offset: this.data.billList.length
      });
      const page = toPage(res);
      const billList = this.data.billList.concat(page.list.map(toBill));
      this.setData({
        billList,
        billCount: page.total || billList.length,
        billTotal: page.total || billList.length,
        hasMore: page.hasMore,
        loadingMore: false,
        dayGroups: groupByDay(billList)
      });
    } catch (err) {
      this.setData({ loadingMore: false });
      wx.showToast({ title: '加载失败，请稍后重试', icon: 'none' });
    }
  },

  async loadBudgetData() {
    this.setData({ loading: true });
    try {
      const { tid, title } = await resolveCurrentTrip(this.data.tripId);
      if (!tid) throw new Error('暂无行程');

      const [budgetData, expenseRes] = await Promise.all([
        api.finance.budget(tid),
        api.finance.expenses(tid, { limit: PAGE_SIZE, offset: 0 })
      ]);

      const budget = Number(budgetData.budget || 0);
      const spent = Number(budgetData.spent || 0);
      const remaining = Number(budgetData.remaining != null ? budgetData.remaining : budget - spent);
      const pct = budget > 0 ? Math.min(100, Math.round((spent / budget) * 100)) : 0;

      const categories = (budgetData.categories || []).map(c => ({
        category: c.category || '其他',
        total: Number(c.total || 0),
        count: Number(c.count || 0),
        icon: CAT_ICONS[c.category] || '🧾'
      }));

      const page = toPage(expenseRes);
      const billList = page.list.map(toBill);

      this.setData({
        tripId: tid,
        tripTitle: title,
        budget,
        spent,
        remaining,
        progressPct: pct,
        overBudget: remaining < 0,
        categories,
        billList,
        billCount: page.total,
        billTotal: page.total,
        hasMore: page.hasMore,
        loadingMore: false,
        dayGroups: groupByDay(billList),
        loading: false,
        offline: false
      });
    } catch (err) {
      this.applyMockFallback();
    }
  },

  applyMockFallback() {
    const budget = 3200;
    const spent = mock.totalPay;
    const remaining = budget - spent;
    const billList = mock.billList.map(b => ({
      id: b.id,
      name: b.name,
      category: b.name === '车费' ? '交通' : '餐饮',
      icon: b.name === '车费' ? '🚗' : '🍜',
      payer: '我',
      spent_on: '',
      money: b.money
    }));
    this.setData({
      tripTitle: '贵阳两日游（示例）',
      budget,
      spent,
      remaining,
      progressPct: Math.round((spent / budget) * 100),
      overBudget: false,
      categories: [
        { category: '餐饮', total: mock.foodMoney, count: 1, icon: '🍜' },
        { category: '交通', total: mock.carMoney, count: 1, icon: '🚗' }
      ],
      billList,
      billCount: billList.length,
      billTotal: billList.length,
      hasMore: false,
      loadingMore: false,
      dayGroups: groupByDay(billList),
      loading: false,
      offline: true
    });
  }
});
