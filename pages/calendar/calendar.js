// 旅行日历 —— s02（Owner: yzh）
// 只改 pages/calendar/**。
// 行程来源：GET /api/trips（接口优先），失败回落本地缓存 yzh.trips；色带按接口的日期字段渲染。
const api = require('../../utils/api.js');
const TRIPS_KEY = 'yzh.trips';
const WEEK = ['日', '一', '二', '三', '四', '五', '六'];

function pad2(n) {
  return n < 10 ? '0' + n : '' + n;
}

function isoOf(date) {
  return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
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

// 优先进行中，其次即将出发，都没有取第一条（种子行程日期已过，只能从全量里挑）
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
  if (!d) return null;
  return {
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
    trip: { name: '', range: '', days: 0, city: '', transport: '' },
    hasTrip: false,
    offline: false,
    errorMsg: '',
    loading: true
  },

  onLoad() {
    this.tripStart = null;
    this.tripEnd = null;
    this.jumped = false;
    const now = new Date();
    this.renderMonth(now.getFullYear(), now.getMonth() + 1);
  },

  onShow() {
    this.fetchTrips();
  },

  // 接口优先：GET /api/trips 全量，选一条最相关的行程渲染色带
  fetchTrips() {
    this.setData({ loading: true });
    api.trips.list()
      .then((list) => {
        this.setData({ offline: false, errorMsg: '', loading: false });
        this.applyTrip(pickTrip(list));
      })
      .catch((err) => {
        this.setData({
          offline: true,
          errorMsg: (err && err.message) || '接口未连接',
          loading: false
        });
        this.applyTrip(readTrip());
      });
  },

  applyTrip(raw) {
    const d = datesOf(raw);
    if (!d) {
      this.tripStart = null;
      this.tripEnd = null;
      this.setData({ hasTrip: false, trip: { name: '', range: '', days: 0, city: '', transport: '' } });
      const now = new Date();
      this.renderMonth(this.data.year || now.getFullYear(), this.data.month || now.getMonth() + 1);
      return;
    }

    this.tripStart = d.start;
    this.tripEnd = d.end;
    this.setData({ hasTrip: true, trip: tripModel(raw) });

    // 第一次拿到数据时跳到行程所在月份，之后尊重用户自己翻月
    let year = this.data.year || new Date().getFullYear();
    let month = this.data.month || new Date().getMonth() + 1;
    if (!this.jumped) {
      year = d.start.getFullYear();
      month = d.start.getMonth() + 1;
      this.jumped = true;
    }
    this.renderMonth(year, month);
  },

  // 生成某个月的日历格子，并把行程日期标记出来
  renderMonth(year, month) {
    const start = this.tripStart;
    const end = this.tripEnd;
    const cells = [];
    const offset = new Date(year, month - 1, 1).getDay();
    for (let i = 0; i < offset; i++) {
      cells.push({ key: 'empty' + i, empty: true });
    }

    const total = new Date(year, month, 0).getDate();
    const today = midnight(new Date());
    for (let d = 1; d <= total; d++) {
      const date = new Date(year, month - 1, d);
      const inTrip = !!start && !!end && date >= start && date <= end;
      cells.push({
        key: 'day' + d,
        day: d,
        empty: false,
        trip: inTrip,
        on: inTrip,
        today: date.getTime() === today.getTime()
      });
    }

    const now = new Date();
    this.setData({
      year: year,
      month: month,
      monthText: year + '年' + month + '月',
      cells: cells,
      isCurrentMonth: year === now.getFullYear() && month === now.getMonth() + 1
    });
  },

  prevMonth() {
    let year = this.data.year;
    let month = this.data.month - 1;
    if (month < 1) {
      month = 12;
      year -= 1;
    }
    this.clearSelected();
    this.renderMonth(year, month);
  },

  nextMonth() {
    let year = this.data.year;
    let month = this.data.month + 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
    this.clearSelected();
    this.renderMonth(year, month);
  },

  backToMonth() {
    const now = new Date();
    this.clearSelected();
    this.renderMonth(now.getFullYear(), now.getMonth() + 1);
  },

  clearSelected() {
    this.setData({ selectedShow: false });
  },

  onDay(e) {
    const index = Number(e.currentTarget.dataset.index);
    const cell = this.data.cells[index];
    if (!cell || cell.empty) return;

    const date = new Date(this.data.year, this.data.month - 1, cell.day);
    let detail = '这一天还没有安排';
    if (this.tripStart && this.tripEnd && date >= this.tripStart && date <= this.tripEnd) {
      detail = this.data.trip.name + ' · 第' + (daysBetween(this.tripStart, date) + 1) + '天';
    }

    this.setData({
      selectedShow: true,
      selectedLabel: this.data.month + '月' + cell.day + '日 星期' + WEEK[date.getDay()],
      selectedDetail: detail
    });
  },

  toggleFilter() {
    this.setData({ filterOn: !this.data.filterOn });
  },

  retry() {
    this.fetchTrips();
  },

  goCreate() {
    wx.navigateTo({ url: '/pages/trip-edit/trip-edit' });
  },

  goTrip() {
    wx.navigateTo({ url: '/pages/trip-detail/trip-detail' });
  }
});
