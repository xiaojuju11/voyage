// 新建行程 —— s01（Owner: yzh）
// 只改 pages/trip-edit/**；创建结果写入本地缓存 yzh.trips，首页/日历/清单/备忘统一读取
const TRIPS_KEY = 'yzh.trips';
const TRANSPORTS = ['高铁', '飞机', '自驾', '大巴', '火车', '待定'];

function pad2(n) {
  return n < 10 ? '0' + n : '' + n;
}

function isoOf(date) {
  return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
}

function parseISO(str) {
  const p = str.split('-');
  return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
}

function dateText(str) {
  const d = parseISO(str);
  return (d.getMonth() + 1) + '月' + d.getDate() + '日';
}

function daysBetween(startStr, endStr) {
  const s = parseISO(startStr);
  const e = parseISO(endStr);
  return Math.round((e - s) / 86400000) + 1;
}

function offsetDay(n) {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + n);
  return d;
}

Page({
  data: {
    form: {
      name: '',
      dest: '',
      startDate: '',
      endDate: '',
      transport: '高铁',
      days: 2
    },
    transportOptions: TRANSPORTS,
    transportIndex: 0,
    startText: '',
    endText: '',
    minDate: ''
  },

  onLoad() {
    const start = isoOf(offsetDay(1));
    const end = isoOf(offsetDay(2));
    this.setData({
      form: {
        name: '',
        dest: '',
        startDate: start,
        endDate: end,
        transport: '高铁',
        days: 2
      },
      minDate: isoOf(offsetDay(0)),
      startText: dateText(start),
      endText: dateText(end)
    });
  },

  onName(e) {
    this.setData({ 'form.name': e.detail.value });
  },

  onDest(e) {
    this.setData({ 'form.dest': e.detail.value });
  },

  onStart(e) {
    const start = e.detail.value;
    let end = this.data.form.endDate;
    if (end < start) end = start;
    this.setData({
      'form.startDate': start,
      'form.endDate': end,
      'form.days': daysBetween(start, end),
      startText: dateText(start),
      endText: dateText(end)
    });
  },

  onEnd(e) {
    const end = e.detail.value;
    this.setData({
      'form.endDate': end,
      'form.days': daysBetween(this.data.form.startDate, end),
      endText: dateText(end)
    });
  },

  onTransport(e) {
    const index = Number(e.detail.value);
    this.setData({
      transportIndex: index,
      'form.transport': TRANSPORTS[index]
    });
  },

  submit() {
    if (this.submitting) return;
    const form = this.data.form;
    const dest = form.dest.trim();
    if (!dest) {
      wx.showToast({ title: '先填一下目的地', icon: 'none' });
      return;
    }

    this.submitting = true;
    const name = form.name.trim() || dest + '之旅';
    const trip = {
      id: 't' + Date.now(),
      name: name,
      dest: dest,
      startDate: form.startDate,
      endDate: form.endDate,
      transport: form.transport,
      days: form.days
    };

    const list = wx.getStorageSync(TRIPS_KEY) || [];
    list.unshift(trip);
    wx.setStorageSync(TRIPS_KEY, list);

    wx.showToast({ title: '行程已创建', icon: 'success' });
    setTimeout(() => {
      this.submitting = false;
      wx.navigateTo({ url: '/pages/trip-detail/trip-detail?tripId=' + trip.id });
    }, 700);
  }
});
