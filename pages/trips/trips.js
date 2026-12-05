// 行程 —— Tab 主页面（Owner: ljy）
// 数据来源：GET /api/trips（api.trips.list），离线仅读本机已缓存的真实行程，绝不展示写死假行程。

const api = require('../../utils/api.js');
const model = require('./model.js');
const CACHE_KEY = 'voyage.trips.cache';

const FILTERS = [
  { key: 'all', label: '全部' },
  { key: 'ongoing', label: '进行中' },
  { key: 'upcoming', label: '即将出发' },
  { key: 'done', label: '已完成' }
];

function readCache() {
  try {
    const list = wx.getStorageSync(CACHE_KEY);
    return Array.isArray(list) ? list : [];
  } catch (e) {
    return [];
  }
}

function writeCache(list) {
  try {
    wx.setStorageSync(CACHE_KEY, Array.isArray(list) ? list : []);
  } catch (e) {}
}

Page({
  data: {
    filter: 'all',
    filters: FILTERS,
    heroTrip: null,
    listTrips: [],
    filtered: [],
    totalCount: 0,
    summary: '',
    loading: true,
    offline: false,
    errorMsg: '',
    sharePrompt: false,
    shareInput: ''
  },

  onLoad() {
    const cached = readCache();
    if (cached.length) {
      this.renderList(model.normalizeTrips(cached));
    }
  },

  onShow() {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ selected: 1 });
    }
    this.fetchTrips();
  },

  onPullDownRefresh() {
    this.fetchTrips(true);
  },

  // ---------- 数据 ----------
  fetchTrips(fromPull) {
    api.trips
      .list()
      .then((list) => {
        const rows = Array.isArray(list) ? list : [];
        writeCache(rows);
        const app = getApp();
        if (app && app.globalData && app.globalData.currentTripId != null) {
          const stillExists = rows.some(r => String(r.id) === String(app.globalData.currentTripId));
          if (!stillExists) app.globalData.currentTripId = rows.length ? rows[0].id : null;
        }
        this.setData({ offline: false, errorMsg: '', loading: false });
        this.renderList(model.normalizeTrips(rows));
      })
      .catch((err) => {
        const cached = readCache();
        this.renderList(model.normalizeTrips(cached));
        this.setData({
          loading: false,
          offline: true,
          errorMsg: (err && err.message) || '接口未连接，暂无法同步行程'
        });
      })
      .then(() => {
        if (fromPull) wx.stopPullDownRefresh();
      });
  },

  retry() {
    this.setData({ offline: false, errorMsg: '' });
    this.fetchTrips();
  },

  renderList(trips) {
    this.allTrips = trips;
    const ongoing = trips.filter((item) => item.filter === 'ongoing').length;
    this.setData({
      totalCount: trips.length,
      summary: trips.length
        ? '共 ' + trips.length + ' 段旅程' + (ongoing ? ' · ' + ongoing + ' 段进行中' : '')
        : '还没有行程，先新建一段旅程'
    });
    this.applyFilter(this.data.filter);
  },

  applyFilter(key) {
    const all = this.allTrips || [];
    const filtered = key === 'all' ? all.slice() : all.filter((item) => item.filter === key);
    this.setData({
      filter: key,
      filtered,
      heroTrip: filtered.length ? filtered[0] : null,
      listTrips: filtered.length > 1 ? filtered.slice(1) : []
    });
  },

  // ---------- 交互 ----------
  onFilter(e) {
    const key = e.currentTarget.dataset.key;
    if (key === this.data.filter) return;
    this.applyFilter(key);
  },

  openTrip(e) {
    const id = e.currentTarget.dataset.id;
    const app = getApp();
    if (app && app.globalData) app.globalData.currentTripId = id;
    wx.navigateTo({ url: '/pages/trip-detail/trip-detail?tripId=' + encodeURIComponent(id) });
  },

  goCreate() {
    wx.navigateTo({ url: '/pages/trip-edit/trip-edit' });
  },

  // AI 快速生成攻略：不传 tripId，进「目的地 + 天数」快速模式
  goAiPlan() {
    wx.navigateTo({ url: '/pages/ai-plan/ai-plan' });
  },

  openSharePrompt() {
    this.setData({ sharePrompt: true, shareInput: '' });
  },

  closeSharePrompt() {
    this.setData({ sharePrompt: false });
  },

  onShareInput(e) {
    this.setData({ shareInput: e.detail.value });
  },

  submitShareCode() {
    const raw = String(this.data.shareInput || '').trim().toLowerCase();
    // 兼容用户粘贴完整链接（如 https://domain/s/abcd1234）或纯 8 位分享码
    const matched = /([23456789a-z]{8})$/.exec(raw);
    if (!matched) {
      wx.showToast({ title: '请输入 8 位分享码', icon: 'none' });
      return;
    }
    this.setData({ sharePrompt: false });
    wx.navigateTo({ url: '/pages/share/share?code=' + matched[1] });
  },

  noop() {}
});
