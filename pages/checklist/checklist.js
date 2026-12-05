// 出行清单 —— s03（Owner: yzh）
// 清单读写全走接口：GET /api/trips/:id/checklist，POST 新增，PUT 勾选，DELETE 删除。
// 接口优先，离线仅回落本机已缓存的真实清单，不再预置任何写死示例项。
const api = require('../../utils/api.js');
const { isoOf, parseISO, midnight, daysBetween } = require('../../utils/date.js');
const TRIPS_CACHE_KEY = 'voyage.trips.cache';
const LIST_CACHE_PREFIX = 'voyage.checklist.cache.';

// 兼容 start_date / end_date 与 startDate / endDate
function datesOf(raw) {
  if (!raw) return null;
  const s = parseISO(raw.start_date || raw.startDate);
  if (!s) return null;
  const e = parseISO(raw.end_date || raw.endDate) || s;
  return { start: midnight(s), end: midnight(e) };
}

function readCachedTrips() {
  try {
    const list = wx.getStorageSync(TRIPS_CACHE_KEY);
    return Array.isArray(list) ? list : [];
  } catch (e) {
    return [];
  }
}

function readListCache(tripId) {
  if (!tripId) return [];
  try {
    const list = wx.getStorageSync(LIST_CACHE_PREFIX + tripId);
    return Array.isArray(list) ? list.map(normalizeItem) : [];
  } catch (e) {
    return [];
  }
}

function writeListCache(tripId, items) {
  if (!tripId) return;
  try {
    wx.setStorageSync(LIST_CACHE_PREFIX + tripId, Array.isArray(items) ? items : []);
  } catch (e) {}
}

function pickTrip(list) {
  if (!list || !list.length) return null;
  const today = isoOf(midnight(new Date()));
  let ongoing = null;
  let upcoming = null;
  list.forEach(function (t) {
    const d = datesOf(t);
    if (!d) return;
    const s = isoOf(d.start);
    const e = isoOf(d.end);
    if (!ongoing && s <= today && today <= e) ongoing = t;
    if (!upcoming && s > today) upcoming = t;
  });
  return ongoing || upcoming || list[0];
}

function tripModel(raw) {
  const d = datesOf(raw);
  if (!d) return { name: '还没有行程', range: '', days: 0 };
  return {
    name: raw.title || raw.name || '未命名行程',
    days: Math.max(1, daysBetween(d.start, d.end) + 1),
    range: (d.start.getMonth() + 1) + '月' + d.start.getDate() + '日–' +
      (d.end.getMonth() + 1) + '月' + d.end.getDate() + '日'
  };
}

function isDone(v) {
  return v === true || v === 1 || v === '1';
}

function normalizeItem(raw) {
  return {
    id: raw.id === undefined ? 'c' + Date.now() : String(raw.id),
    text: raw.text || '',
    done: isDone(raw.done)
  };
}

Page({
  data: {
    trip: { name: '正在读取…', range: '', days: 0 },
    trips: [],
    tripNames: [],
    tripIndex: 0,
    items: [],
    visibleItems: [],
    doneCount: 0,
    percent: 0,
    filter: 'all',
    addShow: false,
    newText: '',
    kb: 0,
    hasTrip: false,
    offline: false,
    errorMsg: '',
    loading: true,
    saving: false,
    templating: false
  },

  onLoad(options) {
    this.kbHandler = (res) => {
      this.setData({ kb: res.height ? res.height * 2 : 0 });
    };
    wx.onKeyboardHeightChange(this.kbHandler);
    this.tripId = (options && options.tripId) ? String(options.tripId) : '';
    this.online = false;
    this.items = [];
  },

  onUnload() {
    if (this.kbHandler) wx.offKeyboardHeightChange(this.kbHandler);
  },

  onShow() {
    this.fetchAll();
  },

  // 接口优先：优先使用全局选中行程，其次自动挑选最相关的一条，再拉清单
  fetchAll() {
    this.setData({ loading: true });
    const app = getApp();
    const globalId = app && app.globalData && app.globalData.currentTripId;
    api.trips.list()
      .then((list) => {
        const trips = Array.isArray(list) ? list : [];
        try { wx.setStorageSync(TRIPS_CACHE_KEY, trips); } catch (e) {}
        const targetId = this.tripId || globalId;
        const raw = (targetId && trips.find(t => String(t.id) === String(targetId))) || pickTrip(trips);
        if (!raw || raw.id === undefined) {
          this.tripId = '';
          this.online = true;
          this.items = [];
          this.setData({
            trips: [],
            tripNames: [],
            tripIndex: 0,
            trip: { name: '还没有行程', range: '', days: 0 },
            hasTrip: false,
            offline: false,
            errorMsg: '',
            loading: false
          });
          this.refresh();
          return null;
        }
        this.tripId = String(raw.id);
        const tripIndex = Math.max(0, trips.findIndex(t => String(t.id) === this.tripId));
        const tripNames = trips.map(t => t.title || t.city || '未命名行程');
        this.setData({
          trips,
          tripNames,
          tripIndex,
          trip: tripModel(raw),
          hasTrip: true
        });
        return api.checklist.list(this.tripId);
      })
      .then((list) => {
        if (list === null) return;
        this.online = true;
        this.items = (list || []).map(normalizeItem);
        writeListCache(this.tripId, this.items);
        this.setData({ offline: false, errorMsg: '', loading: false });
        this.refresh();
        const app = getApp();
        if (app && app.globalData) app.globalData.currentTripId = this.tripId;
      })
      .catch((err) => {
        this.online = false;
        const trips = readCachedTrips();
        const targetId = this.tripId || globalId;
        const raw = (targetId && trips.find(t => String(t.id) === String(targetId))) || pickTrip(trips);
        if (raw && raw.id !== undefined) {
          this.tripId = String(raw.id);
          this.items = readListCache(this.tripId);
          this.setData({
            trips,
            tripNames: trips.map(t => t.title || t.city || '未命名行程'),
            tripIndex: Math.max(0, trips.findIndex(t => String(t.id) === this.tripId)),
            trip: tripModel(raw),
            hasTrip: true,
            offline: true,
            errorMsg: (err && err.message) || '接口未连接',
            loading: false
          });
        } else {
          this.tripId = '';
          this.items = [];
          this.setData({
            trips: [],
            tripNames: [],
            tripIndex: 0,
            trip: { name: '暂未同步行程', range: '', days: 0 },
            hasTrip: false,
            offline: true,
            errorMsg: (err && err.message) || '接口未连接',
            loading: false
          });
        }
        this.refresh();
      });
  },

  onTripPick(e) {
    const idx = Number(e.detail.value) || 0;
    const picked = this.data.trips[idx];
    if (!picked) return;
    this.tripId = String(picked.id);
    const app = getApp();
    if (app && app.globalData) app.globalData.currentTripId = picked.id;
    this.setData({ tripIndex: idx, trip: tripModel(picked) });
    this.fetchAll();
  },

  retry() {
    this.fetchAll();
  },

  // 统一从 this.items 推导页面数据
  refresh() {
    const items = this.items;
    const total = items.length;
    const doneCount = items.filter(function (it) { return it.done; }).length;
    const visibleItems = this.data.filter === 'todo'
      ? items.filter(function (it) { return !it.done; })
      : items;
    this.setData({
      items: items,
      visibleItems: visibleItems,
      doneCount: doneCount,
      percent: total ? Math.round((doneCount / total) * 100) : 0
    });
  },

  saveLocal() {
    writeListCache(this.tripId, this.items);
  },

  onFilter(e) {
    const filter = e.currentTarget.dataset.f;
    this.setData({ filter: filter });
    this.refresh();
  },

  // 一键套用通用出行模板（证件/电子/衣物/洗漱/药品/杂项 共 24 项）
  applyTemplate() {
    if (this.data.templating) return;
    if (!this.online || !this.tripId) {
      wx.showToast({ title: '接口未连接，暂不能套用模板', icon: 'none' });
      return;
    }

    this.setData({ templating: true });
    api.checklist.applyTemplate(this.tripId)
      .then((res) => {
        const added = (res && res.added) || 0;
        wx.showToast({
          title: added ? '已添加 ' + added + ' 项' : '模板项都已存在',
          icon: added ? 'success' : 'none'
        });
        return api.checklist.list(this.tripId);
      })
      .then((list) => {
        this.items = (list || []).map(normalizeItem);
        writeListCache(this.tripId, this.items);
        this.setData({ templating: false, filter: 'all' });
        this.refresh();
      })
      .catch((err) => {
        this.setData({ templating: false });
        wx.showToast({ title: (err && err.message) || '套用失败，请重试', icon: 'none' });
      });
  },

  toggle(e) {
    const id = String(e.currentTarget.dataset.id);
    const target = this.items.filter(function (it) { return String(it.id) === id; })[0];
    if (!target) return;

    const prev = this.items;
    const next = !target.done;
    this.items = this.items.map(function (it) {
      return String(it.id) === id ? { id: it.id, text: it.text, done: next } : it;
    });
    this.refresh();

    if (!this.online || !this.tripId) {
      this.saveLocal();
      wx.showToast({ title: '接口未连接，已存本地缓存', icon: 'none' });
      return;
    }

    api.checklist.toggle(id, next)
      .then(() => {
        writeListCache(this.tripId, this.items);
      })
      .catch((err) => {
        this.items = prev;
        this.refresh();
        wx.showToast({ title: (err && err.message) || '勾选失败，请重试', icon: 'none' });
      });
  },

  onDelete(e) {
    const id = String(e.currentTarget.dataset.id);
    const target = this.items.filter(function (it) { return String(it.id) === id; })[0];
    if (!target) return;

    wx.showModal({
      title: '删除事项',
      content: '确定删除「' + target.text + '」吗？',
      confirmColor: '#385737',
      success: (res) => {
        if (!res.confirm) return;

        const removeLocal = () => {
          this.items = this.items.filter(function (it) { return String(it.id) !== id; });
          this.refresh();
        };

        if (!this.online || !this.tripId) {
          removeLocal();
          this.saveLocal();
          return;
        }

        api.checklist.remove(id)
          .then(() => {
            removeLocal();
            writeListCache(this.tripId, this.items);
          })
          .catch((err) => {
            wx.showToast({ title: (err && err.message) || '删除失败，请重试', icon: 'none' });
          });
      }
    });
  },

  openAdd() {
    if (!this.tripId) {
      wx.showToast({ title: '请先新建一段行程', icon: 'none' });
      return;
    }
    this.setData({ addShow: true, newText: '' });
  },

  closeAdd() {
    this.setData({ addShow: false });
  },

  onNewText(e) {
    this.setData({ newText: e.detail.value });
  },

  saveNew() {
    const text = (this.data.newText || '').trim();
    if (!text) {
      wx.showToast({ title: '写点要带的东西', icon: 'none' });
      return;
    }
    if (this.data.saving) return;

    if (!this.online || !this.tripId) {
      this.items = this.items.concat([{ id: 'c' + Date.now(), text: text, done: false }]);
      this.saveLocal();
      this.setData({ addShow: false, filter: 'all' });
      this.refresh();
      wx.showToast({ title: '接口未连接，已存本地缓存', icon: 'none' });
      return;
    }

    this.setData({ saving: true });
    api.checklist.add(this.tripId, { text: text })
      .then((item) => {
        this.items = this.items.concat([normalizeItem(item || { id: 'c' + Date.now(), text: text, done: false })]);
        writeListCache(this.tripId, this.items);
        this.setData({ addShow: false, filter: 'all', saving: false });
        this.refresh();
      })
      .catch((err) => {
        this.setData({ saving: false });
        wx.showToast({ title: (err && err.message) || '添加失败，请重试', icon: 'none' });
      });
  },

  goCreate() {
    wx.navigateTo({ url: '/pages/trip-edit/trip-edit' });
  },

  goTrip() {
    if (!this.tripId) {
      this.goCreate();
      return;
    }
    const pages = getCurrentPages();
    const prev = pages.length >= 2 ? pages[pages.length - 2] : null;
    if (prev && prev.route === 'pages/trip-detail/trip-detail' && String(prev.tripId || '') === String(this.tripId)) {
      wx.navigateBack({ delta: 1 });
      return;
    }
    wx.navigateTo({ url: '/pages/trip-detail/trip-detail?tripId=' + encodeURIComponent(this.tripId) });
  }
});
