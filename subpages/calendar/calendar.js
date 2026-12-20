// 旅行日历 —— s02（Owner: yzh）
// 只改 pages/calendar/**。
// 行程来源：GET /api/trips（接口优先），失败回落本地缓存 yzh.trips；色带按接口的日期字段渲染。
const api = require('../../utils/api.js');
const nav = require('../../utils/nav.js');
const { parseISO, midnight, daysBetween } = require('../../utils/date.js');
const { pickActiveTrip } = require('../../utils/trip.js');
const CACHE_KEY = 'voyage.trips.cache';
const WEEK = ['日', '一', '二', '三', '四', '五', '六'];

// 后端是 start_date / end_date，本地缓存兼容 startDate / endDate
function datesOf(raw) {
  if (!raw) return null;
  const s = parseISO(raw.start_date || raw.startDate);
  if (!s) return null;
  const e = parseISO(raw.end_date || raw.endDate) || s;
  return { start: midnight(s), end: midnight(e) };
}

function readCachedTrips() {
  try {
    const list = wx.getStorageSync(CACHE_KEY);
    return Array.isArray(list) ? list : [];
  } catch (e) {
    return [];
  }
}

function writeCachedTrips(list) {
  const data = Array.isArray(list) ? list : [];
  try {
    if (typeof wx.setStorage === 'function') wx.setStorage({ key: CACHE_KEY, data });
    else wx.setStorageSync(CACHE_KEY, data);
  } catch (e) {}
}

function pickTrip(list) {
  return pickActiveTrip(list);
}

function tripModel(raw) {
  const d = datesOf(raw);
  if (!d) return null;
  return {
    id: raw.id !== undefined ? String(raw.id) : '',
    start: d.start,
    end: d.end,
    name: raw.title || raw.name || '未命名行程',
    city: raw.city || raw.dest || '未设置目的地',
    transport: raw.transport || '待定',
    days: Math.max(1, daysBetween(d.start, d.end) + 1),
    range: (d.start.getMonth() + 1) + '月' + d.start.getDate() + '日–' +
      (d.end.getMonth() + 1) + '月' + d.end.getDate() + '日'
  };
}

Page({
  data: {
    year: 0,
    month: 0,
    monthText: '',
    week: WEEK,
    cells: [],
    filterOn: false,
    isCurrentMonth: true,
    selectedShow: false,
    selectedLabel: '',
    selectedDetail: '',
    tripList: [],
    activeTripIndex: 0,
    trip: { id: '', name: '', range: '', days: 0, city: '', transport: '' },
    hasTrip: false,
    offline: false,
    errorMsg: '',
    loading: true
  },

  onLoad() {
    this.allTrips = [];
    this.tripStart = null;
    this.tripEnd = null;
    this.jumped = false;
    const cached = readCachedTrips();
    if (cached.length) {
      this._lastCalSig = JSON.stringify(cached);
      this.setData(this.buildTripsPatch(cached, { loading: false }));
      return;
    }
    const now = new Date();
    this.setData(this.buildMonthPatch(now.getFullYear(), now.getMonth() + 1));
  },

  onShow() {
    this.fetchTrips();
  },

  // 接口优先：GET /api/trips 全量，日历同时标记所有行程并支持切换查看
  fetchTrips() {
    if (!this.allTrips.length) {
      this.setData({ loading: true });
    }
    api.trips.list()
      .then((list) => {
        const rows = Array.isArray(list) ? list : [];
        const sig = JSON.stringify(rows);
        if (sig !== this._lastCalSig || this.data.offline || this.data.loading || this.data.errorMsg) {
          this._lastCalSig = sig;
          const patch = this.buildTripsPatch(rows, { offline: false, errorMsg: '', loading: false });
          this.setData(patch);
          writeCachedTrips(rows);
        }
      })
      .catch((err) => {
        const patch = this.buildTripsPatch(readCachedTrips(), {
          offline: true,
          errorMsg: (err && err.message) || '接口未连接',
          loading: false
        });
        this.setData(patch);
      });
  },

  buildTripsPatch(rawList, extra) {
    const models = (rawList || []).map(tripModel).filter(Boolean);
    this.allTrips = models;
    if (!models.length) {
      const app = getApp();
      if (app && app.globalData) app.globalData.currentTripId = null;
      this.tripStart = null;
      this.tripEnd = null;
      this.jumped = false;
      const now = new Date();
      return Object.assign({
        hasTrip: false,
        tripList: [],
        activeTripIndex: 0,
        trip: { id: '', name: '', range: '', days: 0, city: '', transport: '' }
      }, this.buildMonthPatch(this.data.year || now.getFullYear(), this.data.month || now.getMonth() + 1), extra || {});
    }

    const picked = pickTrip(rawList);
    const activeIdx = Math.max(0, picked ? models.findIndex(m => m.id === String(picked.id)) : 0);
    const active = models[activeIdx];
    this.tripStart = active.start;
    this.tripEnd = active.end;

    let year = this.data.year || new Date().getFullYear();
    let month = this.data.month || new Date().getMonth() + 1;
    if (!this.jumped) {
      year = active.start.getFullYear();
      month = active.start.getMonth() + 1;
      this.jumped = true;
    }
    return Object.assign({
      hasTrip: true,
      tripList: models,
      activeTripIndex: activeIdx,
      trip: active
    }, this.buildMonthPatch(year, month), extra || {});
  },

  switchCalTrip(e) {
    const idx = Number(e.currentTarget.dataset.index);
    const target = this.allTrips[idx];
    if (!target) return;
    this.tripStart = target.start;
    this.tripEnd = target.end;
    this.setData(Object.assign(
      { activeTripIndex: idx, trip: target, selectedShow: false },
      this.buildMonthPatch(target.start.getFullYear(), target.start.getMonth() + 1)
    ));
  },

  // 生成某个月的日历格子，标记全部行程区间
  buildMonthPatch(year, month) {
    const trips = this.allTrips || [];
    const cells = [];
    const offset = new Date(year, month - 1, 1).getDay();
    for (let i = 0; i < offset; i++) {
      cells.push({ key: 'empty' + i, empty: true });
    }

    const total = new Date(year, month, 0).getDate();
    const today = midnight(new Date());
    for (let d = 1; d <= total; d++) {
      const date = new Date(year, month - 1, d);
      const inTrip = trips.some(t => date >= t.start && date <= t.end);
      const inActive = !!(this.tripStart && this.tripEnd && date >= this.tripStart && date <= this.tripEnd);
      cells.push({
        key: 'day' + d,
        day: d,
        empty: false,
        trip: inTrip,
        on: inActive || inTrip,
        today: date.getTime() === today.getTime()
      });
    }

    const now = new Date();
    return {
      year: year,
      month: month,
      monthText: year + '年' + month + '月',
      cells: cells,
      isCurrentMonth: year === now.getFullYear() && month === now.getMonth() + 1
    };
  },

  prevMonth() {
    let year = this.data.year;
    let month = this.data.month - 1;
    if (month < 1) {
      month = 12;
      year -= 1;
    }
    this.setData(Object.assign({ selectedShow: false }, this.buildMonthPatch(year, month)));
  },

  nextMonth() {
    let year = this.data.year;
    let month = this.data.month + 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
    this.setData(Object.assign({ selectedShow: false }, this.buildMonthPatch(year, month)));
  },

  backToMonth() {
    const now = new Date();
    this.setData(Object.assign(
      { selectedShow: false },
      this.buildMonthPatch(now.getFullYear(), now.getMonth() + 1)
    ));
  },

  onDay(e) {
    const index = Number(e.currentTarget.dataset.index);
    const cell = this.data.cells[index];
    if (!cell || cell.empty) return;

    const date = new Date(this.data.year, this.data.month - 1, cell.day);
    const matched = (this.allTrips || []).filter(t => date >= t.start && date <= t.end);
    let detail = '这一天暂无行程记录';
    const patch = {
      selectedShow: true,
      selectedLabel: this.data.month + '月' + cell.day + '日 星期' + WEEK[date.getDay()]
    };
    if (matched.length) {
      detail = matched.map(t => t.name + ' · 第' + (daysBetween(t.start, date) + 1) + '天').join('；');
      const firstIdx = this.allTrips.findIndex(t => t === matched[0]);
      if (firstIdx >= 0 && firstIdx !== this.data.activeTripIndex) {
        this.tripStart = matched[0].start;
        this.tripEnd = matched[0].end;
        patch.activeTripIndex = firstIdx;
        patch.trip = matched[0];
      }
    }
    patch.selectedDetail = detail;
    this.setData(patch);
  },

  toggleFilter() {
    this.setData({ filterOn: !this.data.filterOn });
  },

  retry() {
    if (typeof api.clearCache === 'function') api.clearCache();
    this.fetchTrips();
  },

  goCreate() {
    nav.navigateTo({ url: '/subpages/trip-edit/trip-edit' });
  },

  goTrip() {
    const id = this.data.trip && this.data.trip.id;
    if (!id) {
      this.goCreate();
      return;
    }
    const app = getApp();
    if (app && app.globalData) app.globalData.currentTripId = id;
    const pages = getCurrentPages();
    const prev = pages.length >= 2 ? pages[pages.length - 2] : null;
    if (prev && prev.route === 'subpages/trip-detail/trip-detail' && String(prev.tripId || '') === String(id)) {
      nav.navigateBack({ delta: 1 });
      return;
    }
    nav.navigateTo({ url: '/subpages/trip-detail/trip-detail?tripId=' + encodeURIComponent(id) });
  }
});
