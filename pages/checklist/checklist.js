// 出行清单 —— s03（Owner: yzh）
// 只改 pages/checklist/**。
// 清单读写全走接口：GET /api/trips/:id/checklist，POST 新增，PUT 勾选，DELETE 删除。
// 接口优先，失败回落本地 yzh.checklist；写成功后清掉本地 key。
const api = require('../../utils/api.js');
const TRIPS_KEY = 'yzh.trips';
const LIST_KEY = 'yzh.checklist';

// 后端没启动时的兜底示例，仅用于离线展示
const DEFAULT_ITEMS = [
  { id: 'c1', text: '身份证', done: true },
  { id: 'c2', text: '充电宝', done: true },
  { id: 'c3', text: '雨伞', done: false },
  { id: 'c4', text: '舒适的鞋', done: false }
];

function pad2(n) {
  return n < 10 ? '0' + n : '' + n;
}

function parseISO(str) {
  if (!str) return null;
  const p = String(str).split('-');
  if (p.length < 3) return null;
  return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
}

function midnight(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function isoOf(date) {
  return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
}

function daysBetween(a, b) {
  return Math.round((midnight(b) - midnight(a)) / 86400000);
}

// 后端是 start_date / end_date，本地兜底是 startDate / endDate
function datesOf(raw) {
  if (!raw) return null;
  const s = parseISO(raw.start_date || raw.startDate);
  if (!s) return null;
  const e = parseISO(raw.end_date || raw.endDate) || s;
  return { start: midnight(s), end: midnight(e) };
}

function readTrip() {
  const list = wx.getStorageSync(TRIPS_KEY);
  return list && list.length ? list[0] : null;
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

function readList() {
  const list = wx.getStorageSync(LIST_KEY);
  if (list && list.length) return list.map(normalizeItem);
  return DEFAULT_ITEMS.map(normalizeItem);
}

Page({
  data: {
    trip: { name: '', range: '', days: 0 },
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

  onLoad() {
    this.kbHandler = (res) => {
      this.setData({ kb: res.height ? res.height * 2 : 0 });
    };
    wx.onKeyboardHeightChange(this.kbHandler);
    this.tripId = '';
    this.online = false;
    this.items = readList();
    this.refresh();
    this.setData({ trip: tripModel(readTrip()) });
  },

  onUnload() {
    if (this.kbHandler) wx.offKeyboardHeightChange(this.kbHandler);
  },

  onShow() {
    this.fetchAll();
  },

  // 接口优先：先拿行程 id（后端没有"当前行程"接口，用列表里最相关的一条），再拉清单
  fetchAll() {
    this.setData({ loading: true });
    api.trips.list()
      .then((list) => {
        const raw = pickTrip(list);
        if (!raw || raw.id === undefined) {
          // 接口通了但一条行程都没有：提示去新建，不当成"接口未连接"
          this.tripId = '';
          this.online = false;
          this.setData({ hasTrip: false, offline: false, errorMsg: '', loading: false });
          return null;
        }
        this.tripId = String(raw.id);
        this.setData({ trip: tripModel(raw), hasTrip: true, loading: false });
        return api.checklist.list(this.tripId);
      })
      .then((list) => {
        if (list === null) return;
        this.online = true;
        this.items = (list || []).map(normalizeItem);
        this.setData({ offline: false, errorMsg: '', loading: false });
        this.refresh();
        const app = getApp();
        if (app && app.globalData) app.globalData.currentTripId = this.tripId;
      })
      .catch((err) => {
        this.online = false;
        this.setData({
          offline: true,
          errorMsg: (err && err.message) || '接口未连接',
          loading: false
        });
      });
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

  // 仅接口不可用时使用：本地兜底写入
  saveLocal() {
    wx.setStorageSync(LIST_KEY, this.items);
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
      wx.showToast({ title: '接口未连接，已存本地', icon: 'none' });
      return;
    }

    api.checklist.toggle(id, next)
      .then(() => {
        wx.removeStorageSync(LIST_KEY);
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
      confirmColor: '#2E5FA3',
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
            wx.removeStorageSync(LIST_KEY);
            removeLocal();
          })
          .catch((err) => {
            wx.showToast({ title: (err && err.message) || '删除失败，请重试', icon: 'none' });
          });
      }
    });
  },

  openAdd() {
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
      wx.showToast({ title: '接口未连接，已存本地', icon: 'none' });
      return;
    }

    this.setData({ saving: true });
    api.checklist.add(this.tripId, { text: text })
      .then((item) => {
        this.items = this.items.concat([normalizeItem(item || { id: 'c' + Date.now(), text: text, done: false })]);
        wx.removeStorageSync(LIST_KEY);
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
    wx.navigateTo({ url: '/pages/trip-detail/trip-detail' });
  }
});
