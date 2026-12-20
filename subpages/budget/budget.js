const { catIcons } = require('./categories.js');
const api = require('../../utils/api.js');
const nav = require('../../utils/nav.js');
const { groupByDay } = require('../../utils/ledger.js');
const { resolveCurrentTrip } = require('../../utils/trip.js');

const CAT_ICONS = catIcons;
const CACHE_PREFIX = 'voyage.budget.cache.';

// 记账明细分页：首屏 20 条，点「加载更多」再取下一页
const PAGE_SIZE = 20;

function readBudgetCache(tid) {
  if (!tid) return null;
  try {
    const raw = wx.getStorageSync(CACHE_PREFIX + tid);
    return raw && typeof raw === 'object' ? raw : null;
  } catch (e) {
    return null;
  }
}

function writeBudgetCache(tid, data) {
  if (!tid || !data) return;
  try {
    wx.setStorageSync(CACHE_PREFIX + tid, data);
  } catch (e) {}
}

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
    icon: CAT_ICONS[e.category] || 'receipt',
    payer: e.payer || '我',
    spent_on: e.spent_on || '',
    money: Number(e.amount || 0)
  };
}

Page({
  data: {
    tripTitle: '当前行程',
    tripId: null,
    trips: [],
    tripNames: [],
    tripIndex: 0,
    noTrip: false,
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

  goCreate() {
    nav.navigateTo({ url: '/subpages/trip-edit/trip-edit' });
  },

  goExpenseEdit() {
    if (this.data.noTrip || !this.data.tripId) {
      wx.showToast({ title: '请先新建一段行程', icon: 'none' });
      return;
    }
    nav.navigateTo({ url: '/subpages/expense-edit/expense-edit?tripId=' + encodeURIComponent(this.data.tripId) });
  },

  goSettlement() {
    if (this.data.noTrip || !this.data.tripId) {
      wx.showToast({ title: '请先新建一段行程', icon: 'none' });
      return;
    }
    nav.navigateTo({ url: '/subpages/settlement/settlement?tripId=' + encodeURIComponent(this.data.tripId) });
  },

  // 点击账目进入编辑（金额/分摊/日期可改，也可删除）
  editBill(e) {
    if (this.data.offline) {
      wx.showToast({ title: '离线状态下不可编辑，连接后端后可操作', icon: 'none' });
      return;
    }
    const id = e.currentTarget.dataset.id;
    if (!id) return;
    const q = '?expenseId=' + encodeURIComponent(id)
      + (this.data.tripId ? '&tripId=' + this.data.tripId : '');
    nav.navigateTo({ url: '/subpages/expense-edit/expense-edit' + q });
  },

  onLoad(options) {
    const app = getApp();
    const tid = (options && options.tripId) || (app && app.globalData && app.globalData.currentTripId) || null;
    const cached = tid ? readBudgetCache(tid) : null;
    if (cached) {
      this.setData(Object.assign({ tripId: tid, noTrip: false, loading: false }, cached));
    } else if (options && options.tripId) {
      this.setData({ tripId: options.tripId });
    }
  },

  onShow() {
    this.loadBudgetData();
  },

  onTripPick(e) {
    const idx = Number(e.detail.value) || 0;
    const picked = this.data.trips[idx];
    if (!picked) return;
    const app = getApp();
    if (app && app.globalData) app.globalData.currentTripId = picked.id;
    this.setData({ tripId: picked.id, tripIndex: idx, tripTitle: this.data.tripNames[idx], loading: true });
    this.loadBudgetData();
  },

  goSetBudget() {
    if (this.data.offline || !this.data.tripId) return;
    nav.navigateTo({ url: '/subpages/trip-edit/trip-edit?tripId=' + encodeURIComponent(this.data.tripId) });
  },

  retry() {
    api.clearCache();
    this.setData({ offline: false });
    this.loadBudgetData();
  },

  // 追加下一页账目
  async loadMoreBills() {
    const request = this.currentRequest;
    if (this.data.loading || this.data.loadingMore || !this.data.hasMore || !this.data.tripId) return;
    this.setData({ loadingMore: true });
    try {
      const res = await api.finance.expenses(this.data.tripId, {
        limit: PAGE_SIZE,
        offset: this.data.billList.length
      });
      if (this.currentRequest !== request) return;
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
      if (this.currentRequest !== request) return;
      this.setData({ loadingMore: false });
      wx.showToast({ title: '加载失败，请稍后重试', icon: 'none' });
    }
  },

  async loadBudgetData() {
    const request = {};
    this.currentRequest = request;
    if (!this.loadedOnce && !this.data.billList.length && !this.data.budget) {
      this.setData({ loading: true });
    }
    try {
      const { tid, title, trips: rawTrips } = await resolveCurrentTrip(this.data.tripId);
      if (this.currentRequest !== request) return;
      const trips = Array.isArray(rawTrips) ? rawTrips : [];
      const tripNames = trips.map(t => t.title || t.city || '未命名行程');

      if (!tid) {
        this.setData({
          tripId: null,
          tripTitle: '暂无行程',
          trips: [],
          tripNames: [],
          tripIndex: 0,
          noTrip: true,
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
          dayGroups: [],
          loading: false,
          offline: false
        });
        return;
      }

      const [budgetData, expenseRes] = await Promise.all([
        api.finance.budget(tid),
        api.finance.expenses(tid, { limit: PAGE_SIZE, offset: 0 })
      ]);

      if (this.currentRequest !== request) return;
      const budget = Number(budgetData.budget || 0);
      const spent = Number(budgetData.spent || 0);
      const remaining = Number(budgetData.remaining != null ? budgetData.remaining : budget - spent);
      const pct = budget > 0 ? Math.round((spent / budget) * 100) : 0;

      const categories = (budgetData.categories || []).map(c => ({
        category: c.category || '其他',
        total: Number(c.total || 0),
        count: Number(c.count || 0),
        icon: CAT_ICONS[c.category] || 'receipt'
      }));

      const page = toPage(expenseRes);
      const billList = page.list.map(toBill);
      const tripIndex = Math.max(0, trips.findIndex(t => String(t.id) === String(tid)));

      const state = {
        tripId: tid,
        tripTitle: title,
        budget,
        spent,
        remaining,
        progressPct: pct,
        overBudget: budget > 0 && remaining < 0,
        categories,
        billList,
        billCount: page.total,
        billTotal: page.total,
        hasMore: page.hasMore,
        dayGroups: groupByDay(billList)
      };
      writeBudgetCache(tid, state);
      this.loadedOnce = true;

      this.setData({
        ...state,
        trips,
        tripNames,
        tripIndex,
        noTrip: false,
        loadingMore: false,
        loading: false,
        offline: false
      });
    } catch (err) {
      if (this.currentRequest !== request) return;
      if (err && err.status === 404) {
        this.setData({
          tripId: null,
          tripTitle: '暂无行程',
          trips: [],
          tripNames: [],
          tripIndex: 0,
          noTrip: true,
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
          dayGroups: [],
          loading: false,
          offline: false
        });
        return;
      }
      const app = getApp();
      const tid = this.data.tripId || (app && app.globalData && app.globalData.currentTripId);
      const cached = readBudgetCache(tid);
      if (cached) {
        this.setData({
          ...cached,
          noTrip: false,
          loadingMore: false,
          loading: false,
          offline: true
        });
        return;
      }
      this.setData({
        tripTitle: '暂未同步行程',
        noTrip: false,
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
        dayGroups: [],
        loading: false,
        offline: true
      });
    }
  }
});
