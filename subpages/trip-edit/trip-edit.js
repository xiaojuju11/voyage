// 新建行程 —— s01（Owner: yzh）
// 只改 pages/trip-edit/**。
// 创建走 POST /api/trips，成功后清掉本地兜底缓存 yzh.trips；
// 目的地支持高德地理编码（api.amap.geocode），key 未配置时自动跳过，不影响保存。
const api = require('../../utils/api.js');
const { isoOf, parseISO, offsetDay, dateText, dayCount } = require('../../utils/date.js');
const { invalidateTripCaches } = require('../../utils/trip.js');
const TRANSPORTS = ['高铁', '飞机', '自驾', '大巴', '火车', '待定'];

Page({
  data: {
    isEdit: false,
    form: {
      name: '',
      dest: '',
      startDate: '',
      endDate: '',
      transport: '高铁',
      budget: '',
      days: 2
    },
    transportOptions: TRANSPORTS,
    transportIndex: 0,
    startText: '',
    endText: '',
    minDate: '',
    coordText: '',
    geocoding: false,
    loading: false,
    loadError: '',
    submitting: false
  },

  onLoad(options) {
    const start = isoOf(offsetDay(1));
    const end = isoOf(offsetDay(2));
    this.tripId = (options && options.tripId) || '';
    let city = String((options && options.city) || '');
    try { city = decodeURIComponent(city); } catch { city = ''; }
    this.coord = null;
    this.lastDest = '';
    this.amapOn = false;
    this.setData({
      isEdit: !!this.tripId,
      form: {
        name: '',
        dest: this.tripId ? '' : city.trim().slice(0, 100),
        startDate: start,
        endDate: end,
        transport: '高铁',
        budget: '',
        days: 2
      },
      minDate: this.tripId ? '' : isoOf(offsetDay(0)),
      startText: dateText(start),
      endText: dateText(end)
    });
    if (this.tripId) {
      wx.setNavigationBarTitle({ title: '编辑行程' });
      this.loadTrip(this.tripId);
    }
    this.checkAmap();
  },

  retry() {
    api.clearCache();
    return this.loadTrip(this.tripId);
  },

  loadTrip(id) {
    this.setData({ loading: true, loadError: '' });
    return api.trips.get(id)
      .then((t) => {
        if (!t) throw new Error('行程不存在');
        const start = t.start_date || isoOf(offsetDay(1));
        const end = t.end_date || start;
        const idx = Math.max(0, TRANSPORTS.indexOf(t.transport || '高铁'));
        const hasCoord = Number.isFinite(Number(t.lat)) && Number.isFinite(Number(t.lng))
          && t.lat !== null && t.lng !== null && (Number(t.lat) !== 0 || Number(t.lng) !== 0);
        if (hasCoord) this.coord = { lat: Number(t.lat), lng: Number(t.lng) };
        this.lastDest = (t.city || '').trim();
        this.setData({
          form: {
            name: t.title || '',
            dest: t.city || '',
            startDate: start,
            endDate: end,
            transport: t.transport || TRANSPORTS[idx],
            budget: Number(t.budget) > 0 ? String(t.budget) : '',
            days: dayCount(start, end)
          },
          loading: false,
          transportIndex: idx,
          startText: dateText(start),
          endText: dateText(end),
          coordText: hasCoord ? (t.city + ' · ' + Number(t.lng).toFixed(4) + ',' + Number(t.lat).toFixed(4)) : ''
        });
      })
      .catch((err) => {
        this.setData({ loading: false, loadError: err.message || '读取行程失败' });
      });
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
    if (e.detail.value.trim() !== this.lastDest) {
      this.coord = null;
      this.setData({ geocoding: false, coordText: '' });
    }
    this.setData({ 'form.dest': e.detail.value });
  },

  onBudget(e) {
    this.setData({ 'form.budget': e.detail.value });
  },

  // 目的地填完再转坐标：仅在目的地真正变更时才重算，避免编辑页失焦抹掉已有坐标
  onDestBlur() {
    const dest = (this.data.form.dest || '').trim();
    if (!dest) {
      this.coord = null;
      this.lastDest = '';
      this.setData({ coordText: '' });
      return;
    }
    if (dest === this.lastDest && (this.coord || !this.amapOn)) return;
    this.lastDest = dest;
    this.coord = null;
    this.setData({ coordText: '' });
    if (!this.amapOn) return;

    this.setData({ geocoding: true });
    api.amap.geocode(dest, dest)
      .then((res) => {
        if (dest !== this.data.form.dest.trim()) return;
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
        if (dest !== this.data.form.dest.trim()) return;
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
      'form.days': dayCount(start, end),
      startText: dateText(start),
      endText: dateText(end)
    });
  },

  onEnd(e) {
    const end = e.detail.value;
    this.setData({
      'form.endDate': end,
      'form.days': dayCount(this.data.form.startDate, end),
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
    if (this.data.submitting || this.data.loading || this.data.loadError) return;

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

    if (dayCount(form.startDate, form.endDate) > 60) {
      wx.showToast({ title: '单次行程最多 60 天', icon: 'none' });
      return;
    }
    const rawBudget = String(form.budget || '').trim();
    const budget = rawBudget === '' ? 0 : Number(rawBudget);
    if (!Number.isFinite(budget) || budget < 0) {
      wx.showToast({ title: '预算金额不能为负数', icon: 'none' });
      return;
    }

    const payload = {
      title: (form.name || '').trim() || dest + '之旅',
      city: dest,
      start_date: form.startDate,
      end_date: form.endDate,
      transport: form.transport,
      budget: Math.round(budget * 100) / 100
    };
    // trips 表已有 lat/lng 字段，地理编码成功时随行程一起落库；没配 key 时 coord 为空，不影响保存
    if (this.coord) {
      payload.lat = this.coord.lat;
      payload.lng = this.coord.lng;
    }

    const isEdit = this.data.isEdit && this.tripId;
    this.setData({ submitting: true });
    wx.showLoading({ title: isEdit ? '保存中…' : '创建中…', mask: true });

    const req = isEdit ? api.trips.update(this.tripId, payload) : api.trips.create(payload);
    req
      .then((saved) => {
        wx.hideLoading();
        const savedId = (saved && saved.id !== undefined && saved.id !== null) ? saved.id : this.tripId;
        const app = getApp();
        if (app && app.globalData && savedId) {
          app.globalData.currentTripId = String(savedId);
        }
        // 写成功，清理所有行程关联缓存，确保首页/列表/详情/日历即时同步
        invalidateTripCaches(savedId);
        if (!isEdit && savedId && typeof this.getOpenerEventChannel === 'function') {
          const channel = this.getOpenerEventChannel();
          if (channel && typeof channel.emit === 'function') channel.emit('tripCreated', { id: savedId });
        }
        wx.showToast({ title: isEdit ? '修改已保存' : '行程已创建', icon: 'success' });
        setTimeout(() => {
          wx.navigateBack({
            delta: 1,
            fail() {
              wx.switchTab({ url: '/pages/trips/trips' });
            }
          });
        }, 700);
      })
      .catch((err) => {
        wx.hideLoading();
        this.setData({ submitting: false });
        wx.showToast({ title: (err && err.message) || (isEdit ? '保存失败，请重试' : '创建失败，请重试'), icon: 'none' });
      });
  }
});
