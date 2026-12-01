// 新建行程 —— s01（Owner: yzh）
// 只改 pages/trip-edit/**。
// 创建走 POST /api/trips，成功后清掉本地兜底缓存 yzh.trips；
// 目的地支持高德地理编码（api.amap.geocode），key 未配置时自动跳过，不影响保存。
const api = require('../../utils/api.js');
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
    minDate: '',
    coordText: '',
    geocoding: false,
    submitting: false
  },

  onLoad() {
    const start = isoOf(offsetDay(1));
    const end = isoOf(offsetDay(2));
    this.coord = null;
    this.amapOn = false;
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
    this.checkAmap();
  },

  // 先问后端 key 是否配好；没配就直接跳过地理编码（不弹错误框）
  checkAmap() {
    api.amap.config()
      .then((res) => {
        this.amapOn = !!(res && res.configured);
      })
      .catch(() => {
        this.amapOn = false;
      });
  },

  onName(e) {
    this.setData({ 'form.name': e.detail.value });
  },

  onDest(e) {
    this.setData({ 'form.dest': e.detail.value });
  },

  // 目的地填完再转坐标，避免每敲一个字就请求一次高德
  onDestBlur() {
    const dest = (this.data.form.dest || '').trim();
    this.coord = null;
    this.setData({ coordText: '' });
    if (!dest || !this.amapOn) return;

    this.setData({ geocoding: true });
    api.amap.geocode(dest, dest)
      .then((res) => {
        const loc = res && res.location;
        if (!loc || loc.lng === undefined || loc.lat === undefined) {
          this.setData({ geocoding: false });
          return;
        }
        const lng = Number(loc.lng);
        const lat = Number(loc.lat);
        this.coord = { lng: lng, lat: lat };
        this.setData({
          geocoding: false,
          coordText: (res.formatted_address || dest) + ' · ' + lng.toFixed(4) + ',' + lat.toFixed(4)
        });
      })
      .catch(() => {
        // 地址查不到 / 网络慢：保持原输入，允许继续保存
        this.coord = null;
        this.setData({ geocoding: false, coordText: '' });
      });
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
    if (this.data.submitting) return;

    const form = this.data.form;
    const dest = (form.dest || '').trim();
    if (!dest) {
      wx.showToast({ title: '先填一下目的地', icon: 'none' });
      return;
    }
    if (form.endDate < form.startDate) {
      wx.showToast({ title: '结束日期不能早于开始日期', icon: 'none' });
      return;
    }

    const payload = {
      title: (form.name || '').trim() || dest + '之旅',
      city: dest,
      start_date: form.startDate,
      end_date: form.endDate,
      transport: form.transport,
      budget: 0
    };
    // trips 表已有 lat/lng 字段，地理编码成功时随行程一起落库；没配 key 时 coord 为空，不影响保存
    if (this.coord) {
      payload.lat = this.coord.lat;
      payload.lng = this.coord.lng;
    }

    this.setData({ submitting: true });
    wx.showLoading({ title: '创建中…', mask: true });

    api.trips.create(payload)
      .then(() => {
        wx.hideLoading();
        // 写成功，清掉本地兜底数据，首页/日历下次直接以接口为准
        wx.removeStorageSync(TRIPS_KEY);
        this.setData({ submitting: false });
        wx.showToast({ title: '行程已创建', icon: 'success' });
        setTimeout(() => {
          wx.navigateBack({
            delta: 1,
            fail() {
              wx.switchTab({ url: '/pages/index/index' });
            }
          });
        }, 700);
      })
      .catch((err) => {
        wx.hideLoading();
        this.setData({ submitting: false });
        wx.showToast({ title: (err && err.message) || '创建失败，请重试', icon: 'none' });
      });
  }
});
