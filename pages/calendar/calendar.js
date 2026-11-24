// 旅行日历 —— s02（Owner: yzh）
// 只改 pages/calendar/**；行程数据从本地缓存 yzh.trips 读取（由「新建行程」写入）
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
    id: 'demo',
    name: '贵阳两日游',
    dest: '贵阳',
    startDate: isoOf(start),
    endDate: isoOf(end),
    transport: '高铁'
  };
}

function readTrip() {
  const list = wx.getStorageSync(TRIPS_KEY);
  if (list && list.length) return list[0];
  return defaultTrip();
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
    trip: { name: '', range: '', days: 0, dest: '', transport: '' }
  },

  onLoad() {
    const now = new Date();
    this.renderMonth(now.getFullYear(), now.getMonth() + 1);
  },

  onShow() {
    const now = new Date();
    const year = this.data.year || now.getFullYear();
    const month = this.data.month || now.getMonth() + 1;
    this.renderMonth(year, month);
  },

  // 生成某个月的日历格子，并把行程日期标记出来
  renderMonth(year, month) {
    const raw = readTrip();
    const start = midnight(parseISO(raw.startDate));
    const end = midnight(parseISO(raw.endDate));
    this.tripStart = start;
    this.tripEnd = end;

    const cells = [];
    const offset = new Date(year, month - 1, 1).getDay();
    for (let i = 0; i < offset; i++) {
      cells.push({ key: 'empty' + i, empty: true });
    }

    const total = new Date(year, month, 0).getDate();
    const today = midnight(new Date());
    for (let d = 1; d <= total; d++) {
      const date = new Date(year, month - 1, d);
      const inTrip = date >= start && date <= end;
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
      isCurrentMonth: year === now.getFullYear() && month === now.getMonth() + 1,
      trip: {
        name: raw.name,
        dest: raw.dest
          ? raw.dest
          : '未设置目的地',
        transport: raw.transport ? raw.transport : '待定',
        days: Math.max(1, daysBetween(start, end) + 1),
        range:
          (start.getMonth() + 1) + '月' + start.getDate() + '日–' +
          (end.getMonth() + 1) + '月' + end.getDate() + '日'
      }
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
    if (date >= this.tripStart && date <= this.tripEnd) {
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

  goTrip() {
    wx.navigateTo({ url: '/pages/trip-detail/trip-detail' });
  }
});
