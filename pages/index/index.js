// 首页 —— Owner: yzh
// 只改 pages/index/**；app.json / app.wxss / utils 一律不动。
// 数据来源：GET /api/trips（接口优先）；后端没启动或请求失败时回落本地缓存 yzh.trips，保证不白屏。
const api = require('../../utils/api.js');
const TRIPS_KEY = 'yzh.trips';

const ENTRIES = [
  { title: '新建行程', desc: '目的地和日期', path: '/pages/trip-edit/trip-edit', icon: 'edit' },
  { title: '旅行日历', desc: '看清行程日期', path: '/pages/calendar/calendar', icon: 'cal' },
  { title: '出行清单', desc: '出发前不落东西', path: '/pages/checklist/checklist', icon: 'list' },
  { title: '备忘录', desc: '记下重要提醒', path: '/pages/notes/notes', icon: 'note' }
];

const TIPS = [
  '出发前把证件和车票放进随身小包，过安检会快很多。',
  '山区早晚温差大，多带一件薄外套总没错。',
  '把离线地图提前下好，路上没信号也不慌。',
  '行程别排太满，留半天空档给意外惊喜。',
  '酒店地址截图存进相册，深夜打车不用现翻。'
];

function pad2(n) {
  return n < 10 ? '0' + n : '' + n;
}

function isoOf(date) {
  return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
}

// iOS 对 'YYYY-MM-DD' 解析不稳定，这里统一手动拆
function parseISO(str) {
  if (!str) return null;
  const p = String(str).split('-');
  if (p.length < 3) return null;
  return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
}

function midnight(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function daysBetween(a, b) {
  return Math.round((midnight(b) - midnight(a)) / 86400000);
}

// 后端字段是 start_date / end_date，第一阶段本地缓存是 startDate / endDate，两种都认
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

function buildModel(raw) {
  const d = datesOf(raw);
  if (!d) return null;

  const start = d.start;
  const end = d.end;
  const days = Math.max(1, daysBetween(start, end) + 1);
  const range = (start.getMonth() + 1) + '月' + start.getDate() + '日–' +
    (end.getMonth() + 1) + '月' + end.getDate() + '日';
  const today = midnight(new Date());

  let badge = '';
  if (today < start) {
    badge = '还有' + daysBetween(today, start) + '天';
  } else if (today > end) {
    badge = '已结束';
  } else {
    badge = '第' + (daysBetween(start, today) + 1) + '天';
  }

  return {
    id: raw.id,
    name: raw.title || raw.name || ((raw.city || raw.dest) ? (raw.city || raw.dest) + '之旅' : '未命名行程'),
    range: range,
    days: days,
    badge: badge
  };
}

// 优先"进行中"，其次"即将出发"，都没有就取第一条（种子行程日期已过，全量列表里才看得到）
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

Page({
  data: {
    entries: ENTRIES,
    trip: null,
    hasTrip: false,
    offline: false,
    errorMsg: '',
    loading: true,
    tip: TIPS[0]
  },

  onLoad() {
    const idx = new Date().getDate() % TIPS.length;
    this.setData({ tip: TIPS[idx] });
  },

  onShow() {
    // 自定义 TabBar 高亮（首页 = 第 0 个）
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ selected: 0 });
    }
    this.fetchTrip();
  },

  // 接口优先：先按"即将出发"查，为空再拉全量；失败回落到本地缓存
  fetchTrip() {
    this.setData({ loading: true });
    const fallback = buildModel(readTrip());

    api.trips.list({ status: 'upcoming' })
      .then(function (list) {
        if (list && list.length) return list;
        return api.trips.list();
      })
      .then((list) => {
        const trip = buildModel(pickTrip(list));
        if (!trip) {
          this.setData({ trip: null, hasTrip: false, offline: false, errorMsg: '', loading: false });
          return;
        }
        // 其他模块（清单/备忘/花费）用这个 id 找当前行程
        const app = getApp();
        if (app && app.globalData && trip.id !== undefined) app.globalData.currentTripId = trip.id;
        this.setData({ trip: trip, hasTrip: true, offline: false, errorMsg: '', loading: false });
      })
      .catch((err) => {
        this.setData({
          trip: fallback,
          hasTrip: !!fallback,
          offline: true,
          errorMsg: (err && err.message) || '接口未连接',
          loading: false
        });
      });
  },

  retry() {
    this.fetchTrip();
  },

  goCreate() {
    wx.navigateTo({ url: '/pages/trip-edit/trip-edit' });
  },

  goPage(e) {
    const path = e.currentTarget.dataset.path;
    if (!path) return;
    // 只允许跳到本页配置过的工具页，避免 data-path 被外部数据污染时跳到任意页面
    if (!ENTRIES.some(entry => entry.path === path)) return;
    wx.navigateTo({ url: path });
  },

  goTrips() {
    wx.switchTab({ url: '/pages/trips/trips' });
  }
});
