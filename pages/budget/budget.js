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

  onShow() {
    this.loadBudgetData();
  },

  retry() {
    this.setData({ offline: false });
    this.loadBudgetData();
  },

  async loadBudgetData() {
    this.setData({ loading: true });
    try {
      const { tid, title } = await resolveCurrentTrip();
      if (!tid) throw new Error('暂无行程');

      const [budgetData, expenses] = await Promise.all([
        api.finance.budget(tid),
        api.finance.expenses(tid)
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

      const billList = (Array.isArray(expenses) ? expenses : []).map(e => ({
        id: e.id,
        name: e.note || e.category || '消费',
        category: e.category || '其他',
        icon: CAT_ICONS[e.category] || '🧾',
        payer: e.payer || '我',
        spent_on: e.spent_on || '',
        money: Number(e.amount || 0)
      }));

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
        billCount: billList.length,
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
      dayGroups: groupByDay(billList),
      loading: false,
      offline: true
    });
  }
});
