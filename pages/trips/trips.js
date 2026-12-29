// 行程 —— Tab 主页面（Owner: ljy）
// 数据来源：GET /api/trips（api.trips.list），离线仅读本机已缓存的真实行程，绝不展示写死假行程。

const api = require('../../utils/api.js');
const { pickActiveTrip } = require('../../utils/trip');
const nav = require('../../utils/nav.js');
const { syncTabBar, setTabBarHidden } = require('../../utils/tabbar.js');
const { parseShareCode, openSharedTrip, scanShareCode } = require('../../utils/share-code.js');
const model = require('./model.js');
const CACHE_KEY = 'voyage.trips.cache';

const { todayStr } = require('../../utils/date');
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
  const data = Array.isArray(list) ? list : [];
  try {
    if (typeof wx.setStorage === 'function') wx.setStorage({ key: CACHE_KEY, data });
    else wx.setStorageSync(CACHE_KEY, data);
  } catch (e) {}
}

Page({
  data: {
    filter: 'all',
    filters: FILTERS,
    heroTrip: null,
    listTrips: [],
    hasFiltered: false,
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
      this._lastSig = JSON.stringify(cached);
      this.setData(this.buildListPatch(model.normalizeTrips(cached), { loading: false }));
    }
  },

  onShow() {
    syncTabBar(this, 1, this.data.sharePrompt);
    this.fetchTrips();
  },

  onHide() {
    setTabBarHidden(this, false);
  },

  onUnload() {
    setTabBarHidden(this, false);
  },

  onPullDownRefresh() {
    this.fetchTrips(true);
  },

  // ---------- 数据 ----------
  fetchTrips(fromPull) {
    if (fromPull && typeof api.clearCache === 'function') api.clearCache(false);
    api.trips
      .list()
      .then((list) => {
        const rows = Array.isArray(list) ? list : [];
        const app = getApp();
        if (app && app.globalData && app.globalData.currentTripId != null) {
          const stillExists = rows.some(r => String(r.id) === String(app.globalData.currentTripId));
          if (!stillExists) app.globalData.currentTripId = rows.length ? pickActiveTrip(rows).id : null;
        }
        const sig = todayStr() + JSON.stringify(rows);
        if (sig !== this._lastSig || this.data.offline || this.data.loading || this.data.errorMsg) {
          this._lastSig = sig;
          const patch = this.buildListPatch(model.normalizeTrips(rows), {
            offline: false,
            errorMsg: '',
            loading: false
          });
          this.setData(patch);
          writeCache(rows);
        }
      })
      .catch((err) => {
        const cached = readCache();
        const patch = this.buildListPatch(model.normalizeTrips(cached), {
          loading: false,
          offline: true,
          errorMsg: (err && err.message) || '接口未连接，暂无法同步行程'
        });
        this.setData(patch);
      })
      .then(() => {
        if (fromPull) wx.stopPullDownRefresh();
      });
  },

  retry() {
    if (typeof api.clearCache === 'function') api.clearCache(false);
    this.setData({ offline: false, errorMsg: '' });
    this.fetchTrips();
  },

  buildListPatch(trips, extra) {
    // 进行中的旅程优先，未来按出发时间，历史按最近一次出发。
    const order = { ongoing: 0, upcoming: 1, done: 2 };
    this.allTrips = trips.slice().sort((a, b) => order[a.filter] - order[b.filter] ||
      (a.filter === 'done' ? b.startTime - a.startTime : a.startTime - b.startTime));
    const ongoing = trips.filter((item) => item.filter === 'ongoing').length;
    const filterPatch = this.buildFilterPatch(this.data.filter);
    return Object.assign({
      totalCount: trips.length,
      summary: trips.length
        ? '共 ' + trips.length + ' 段旅程' + (ongoing ? ' · ' + ongoing + ' 段进行中' : '')
        : '还没有行程，先新建一段旅程'
    }, filterPatch, extra || {});
  },

  buildFilterPatch(key) {
    const all = this.allTrips || [];
    const filtered = key === 'all' ? all.slice() : all.filter((item) => item.filter === key);
    return {
      filter: key,
      hasFiltered: filtered.length > 0,
      heroTrip: filtered.length ? filtered[0] : null,
      listTrips: filtered.length > 1 ? filtered.slice(1) : []
    };
  },

  // ---------- 交互 ----------
  onFilter(e) {
    const key = e.currentTarget.dataset.key;
    if (key === this.data.filter) return;
    this.setData(this.buildFilterPatch(key));
  },

  openTrip(e) {
    const id = e.currentTarget.dataset.id;
    const app = getApp();
    if (app && app.globalData) app.globalData.currentTripId = id;
    nav.navigateTo({ url: '/subpages/trip-detail/trip-detail?tripId=' + encodeURIComponent(id) });
  },

  goCreate() {
    nav.navigateTo({ url: '/subpages/trip-edit/trip-edit' });
  },

  openTripMenu() {
    wx.showActionSheet({
      itemList: ['扫一扫 / 相册识别二维码', '输入分享码查看好友行程', '打开旅行日历'],
      success: ({ tapIndex }) => {
        if (tapIndex === 0) this.scanShare();
        if (tapIndex === 1) this.openSharePrompt();
        if (tapIndex === 2) nav.navigateTo({ url: '/subpages/calendar/calendar' });
      }
    });
  },

  scanShare() {
    this.setData({ sharePrompt: false });
    setTabBarHidden(this, false);
    scanShareCode();
  },

  openSharePrompt() {
    setTabBarHidden(this, true);
    this.setData({ sharePrompt: true, shareInput: '' });
  },

  closeSharePrompt() {
    this.setData({ sharePrompt: false });
    setTabBarHidden(this, false);
  },

  onShareInput(e) {
    this.setData({ shareInput: e.detail.value });
  },

  submitShareCode() {
    const code = parseShareCode(this.data.shareInput);
    if (!code) {
      wx.showToast({ title: '请输入有效的 8 位分享码', icon: 'none' });
      return;
    }
    this.setData({ sharePrompt: false });
    setTabBarHidden(this, false);
    openSharedTrip(code);
  },

  noop() {}
});
