// 出行清单 —— s03（Owner: yzh）
// 只改 pages/checklist/**；清单存本地缓存 yzh.checklist，行程信息读 yzh.trips
const TRIPS_KEY = 'yzh.trips';
const LIST_KEY = 'yzh.checklist';

const DEFAULT_ITEMS = [
  { id: 'c1', text: '身份证', done: true },
  { id: 'c2', text: '充电宝', done: true },
  { id: 'c3', text: '雨伞', done: false },
  { id: 'c4', text: '舒适的鞋', done: false }
];

function pad2(n) {
  return n < 10 ? '0' + n : '' + n;
}

function isoOf(date) {
  return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
}

function parseISO(str) {
  if (!str) return null;
  const p = str.split('-');
  return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
}

function midnight(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function daysBetween(a, b) {
  return Math.round((midnight(b) - midnight(a)) / 86400000);
}

function defaultTrip() {
  const start = midnight(new Date());
  start.setDate(start.getDate() + 4);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return {
    name: '贵阳两日游',
    dest: '贵阳',
    startDate: isoOf(start),
    endDate: isoOf(end),
    transport: '高铁'
  };
}

function readTrip() {
  const list = wx.getStorageSync(TRIPS_KEY);
  const raw = list && list.length ? list[0] : defaultTrip();
  const s = parseISO(raw.startDate);
  const e = parseISO(raw.endDate);
  return {
    name: raw.name,
    days: Math.max(1, daysBetween(s, e) + 1),
    range:
      (s.getMonth() + 1) + '月' + s.getDate() + '日–' +
      (e.getMonth() + 1) + '月' + e.getDate() + '日'
  };
}

function readList() {
  const list = wx.getStorageSync(LIST_KEY);
  return list && list.length ? list : DEFAULT_ITEMS;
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
    kb: 0
  },

  onLoad() {
    this.kbHandler = (res) => {
      this.setData({ kb: res.height ? res.height * 2 : 0 });
    };
    wx.onKeyboardHeightChange(this.kbHandler);
    this.items = readList();
    this.refresh();
    this.setData({ trip: readTrip() });
  },

  onUnload() {
    if (this.kbHandler) wx.offKeyboardHeightChange(this.kbHandler);
  },

  onShow() {
    this.setData({ trip: readTrip() });
    this.refresh();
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

  save() {
    wx.setStorageSync(LIST_KEY, this.items);
  },

  onFilter(e) {
    const filter = e.currentTarget.dataset.f;
    this.setData({ filter: filter });
    this.refresh();
  },

  toggle(e) {
    const id = e.currentTarget.dataset.id;
    this.items = this.items.map(function (it) {
      return it.id === id ? { id: it.id, text: it.text, done: !it.done } : it;
    });
    this.save();
    this.refresh();
  },

  onDelete(e) {
    const id = e.currentTarget.dataset.id;
    const target = this.items.filter(function (it) { return it.id === id; })[0];
    if (!target) return;
    wx.showModal({
      title: '删除事项',
      content: '确定删除「' + target.text + '」吗？',
      confirmColor: '#2E5FA3',
      success: (res) => {
        if (!res.confirm) return;
        this.items = this.items.filter(function (it) { return it.id !== id; });
        this.save();
        this.refresh();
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
    this.items = this.items.concat([{ id: 'c' + Date.now(), text: text, done: false }]);
    this.save();
    this.setData({ addShow: false, filter: 'all' });
    this.refresh();
  },

  goTrip() {
    wx.navigateTo({ url: '/pages/trip-detail/trip-detail' });
  }
});
