// AI 排行程 —— 借鉴开源 travel-road-sage 的「生成攻略」流程：
// 填偏好 → 生成结构化草稿 → 预览确认 → 一键导入时间轴。
// 与聊天助手的区别：这里输出可直接落库的 { 日期, 时间, 地点 } 结构，而不是一段文字。
//
// 两种模式：
//   trip  模式（?tripId=x）：为已有行程排日程，生成后「导入到行程」；
//   quick 模式（无参数）：只有目的地和天数也能用，「保存为新行程」一步建行程 + 导入。
const api = require('../../utils/api.js');
const { resolveCurrentTrip, invalidateTripCaches } = require('../../utils/trip.js');
const { isoOf, offsetDay } = require('../../utils/date.js');
const THEME = require('../../utils/theme.js');

const PRESET_TEXTS = ['少走路', '亲子', '美食优先', '文艺打卡', '想看夜景'];

Page({
  data: {
    mode: 'trip',
    tripId: null,
    trips: [],
    tripNames: [],
    tripPickerIndex: 0,
    city: '',
    range: '',
    preferences: '',
    presets: [],
    loading: false,
    applying: false,
    saving: false,
    generated: false,
    editingPlan: false,
    plan: [],
    planTitle: '',
    dayCount: 0,
    itemCount: 0,
    source: '',
    error: '',
    // quick 模式专属
    cities: [],
    cityInput: '',
    days: 3,
    startDate: '',
    minDate: ''
  },

  onLoad(options) {
    const tripId = (options && options.tripId) || '';
    this._rawTripId = tripId;
    this.setData({ presets: PRESET_TEXTS.map(text => ({ text, on: false })), startDate: isoOf(offsetDay(1)), minDate: isoOf(offsetDay(0)) });
    this.loadCities();
    this.loadTripOptions(tripId);
    if (tripId) {
      this.setData({ mode: 'trip' });
      this.loadTrip(tripId);
    } else {
      this.setData({ mode: 'quick' });
    }
  },

  loadTripOptions(activeId) {
    api.trips.list()
      .then((list) => {
        const trips = Array.isArray(list) ? list : [];
        const tripNames = trips.map(t => (t.title || t.city || '未命名') + (t.city ? '（' + t.city + '）' : ''));
        const idx = activeId ? Math.max(0, trips.findIndex(t => String(t.id) === String(activeId))) : 0;
        this.setData({ trips, tripNames, tripPickerIndex: idx });
      })
      .catch(() => {});
  },

  switchMode(e) {
    const mode = e.currentTarget.dataset.mode;
    if (!mode || mode === this.data.mode) return;
    this.setData({ mode, generated: false, plan: [], error: '', source: '' });
    if (mode === 'trip' && !this.data.tripId) {
      const target = this.data.trips[this.data.tripPickerIndex];
      const tid = (target && target.id) || this._rawTripId || '';
      this.loadTrip(tid);
    }
  },

  onTripPick(e) {
    const idx = Number(e.detail.value) || 0;
    const picked = this.data.trips[idx];
    if (!picked) return;
    this.setData({ tripPickerIndex: idx, generated: false, plan: [], error: '', source: '' });
    this._rawTripId = String(picked.id);
    this.loadTrip(picked.id);
  },

  async loadTrip(tripId) {
    this.setData({ error: '' });
    try {
      const { tid } = await resolveCurrentTrip(tripId, '当前行程');
      if (!tid) throw new Error('还没有行程，可切到「自由选目的地」直接生成');
      const trip = await api.trips.get(tid);
      const idx = this.data.trips.findIndex(t => String(t.id) === String(tid));
      this.setData({
        tripId: String(tid),
        tripPickerIndex: idx >= 0 ? idx : this.data.tripPickerIndex,
        city: trip.city || '',
        range: (trip.start_date || '') + ' 至 ' + (trip.end_date || ''),
        error: ''
      });
      return true;
    } catch (err) {
      this.setData({ error: (err && err.message) || '读取行程失败，请检查后端是否启动' });
      return false;
    }
  },

  // 内置城市 chips 拉不到就纯手输，不阻塞页面
  loadCities() {
    api.planner.cities()
      .then(r => this.setData({ cities: (r && r.cities) || [] }))
      .catch(() => {});
  },

  onPref(e) {
    const val = e.detail.value || '';
    const tokens = val.split(/[；;，,\n]+/).map(s => s.trim()).filter(Boolean);
    const presets = this.data.presets.map(p => ({ text: p.text, on: tokens.indexOf(p.text) >= 0 }));
    this.setData({ preferences: val, presets });
  },

  // 点标签时保留用户已手写的自定义偏好，仅增删该预设词条
  pickPreset(e) {
    const text = e.currentTarget.dataset.text;
    const presets = this.data.presets.map(p => (p.text === text ? { text, on: !p.on } : p));
    const toggledOn = (presets.find(p => p.text === text) || {}).on;
    const currentTokens = String(this.data.preferences || '')
      .split(/[；;，,\n]+/)
      .map(s => s.trim())
      .filter(Boolean);
    const nextTokens = toggledOn
      ? (currentTokens.indexOf(text) >= 0 ? currentTokens : currentTokens.concat([text]))
      : currentTokens.filter(t => t !== text);
    this.setData({ presets, preferences: nextTokens.join('；') });
  },

  // ---------- quick 模式表单 ----------
  onCity(e) {
    this.setData({ cityInput: e.detail.value });
  },

  pickCity(e) {
    this.setData({ cityInput: e.currentTarget.dataset.city });
  },

  onDaysDec() {
    this.setData({ days: Math.max(1, this.data.days - 1) });
  },

  onDaysInc() {
    this.setData({ days: Math.min(10, this.data.days + 1) });
  },

  onDate(e) {
    this.setData({ startDate: e.detail.value });
  },

  // 行程结束日期 = 出发日期 + 天数 - 1（含头含尾）
  endDate() {
    return isoOf(offsetDay(this.data.days - 1, this.data.startDate));
  },

  acceptPlan(res) {
    const plan = (res && res.days) || [];
    const itemCount = plan.reduce((s, d) => s + ((d.items || []).length), 0);
    this.setData({
      plan,
      planTitle: (res && res.title) || '',
      dayCount: plan.length,
      itemCount,
      source: (res && res.source) || '',
      generated: true,
      editingPlan: false,
      loading: false
    });
    if (!itemCount) {
      wx.showToast({ title: '没生成出安排，换个偏好再试', icon: 'none' });
    }
  },

  failPlan(err) {
    this.setData({ loading: false, error: (err && err.message) || '生成失败，请稍后重试' });
  },

  async generate() {
    if (this.data.loading) return;

    if (this.data.mode === 'quick') {
      const city = (this.data.cityInput || '').trim();
      if (!city) {
        wx.showToast({ title: '先填目的地', icon: 'none' });
        return;
      }
      this.setData({ loading: true, error: '', generated: false });
      api.planner.quick({
        city,
        days: this.data.days,
        start_date: this.data.startDate,
        preferences: (this.data.preferences || '').trim()
      }).then(this.acceptPlan.bind(this)).catch(this.failPlan.bind(this));
      return;
    }

    if (!this.data.tripId && this._rawTripId) {
      await this.loadTrip(this._rawTripId);
    }
    if (!this.data.tripId) {
      if (!this.data.error) wx.showToast({ title: '没有可用行程', icon: 'none' });
      return;
    }
    this.setData({ loading: true, error: '', generated: false });
    api.planner.generate(this.data.tripId, (this.data.preferences || '').trim())
      .then(this.acceptPlan.bind(this)).catch(this.failPlan.bind(this));
  },

  // trip 模式：导入到现有行程
  apply() {
    if (this.data.applying) return;
    if (!this.data.itemCount) {
      wx.showToast({ title: '还没有可导入的安排', icon: 'none' });
      return;
    }

    wx.showModal({
      title: '导入到行程',
      content: '将把 ' + this.data.itemCount + ' 个安排写入行程时间轴，导入后仍可手动增删。',
      confirmText: '导入',
      confirmColor: THEME.INK_GREEN,
      success: (res) => {
        if (!res.confirm) return;
        this.setData({ applying: true });
        api.planner.apply(this.data.tripId, this.data.plan)
          .then((r) => {
            invalidateTripCaches(this.data.tripId);
            wx.showToast({ title: '已导入 ' + ((r && r.created) || 0) + ' 个安排', icon: 'success' });
            setTimeout(() => {
              const pages = getCurrentPages();
              if (pages.length > 1) {
                wx.navigateBack({ delta: 1 });
              } else {
                wx.redirectTo({ url: '/subpages/trip-detail/trip-detail?tripId=' + this.data.tripId });
              }
            }, 900);
          })
          .catch((err) => {
            this.setData({ applying: false });
            wx.showToast({ title: (err && err.message) || '导入失败，请重试', icon: 'none' });
          });
      }
    });
  },

  // quick 模式：一步「建行程 + 导入」，失败不会留半截（导入失败时行程已建，提示里说明）
  save() {
    if (this.data.saving) return;
    if (!this.data.itemCount) {
      wx.showToast({ title: '还没有可保存的安排', icon: 'none' });
      return;
    }
    const city = (this.data.cityInput || '').trim();
    wx.showModal({
      title: '保存为新行程',
      content: '将创建「' + city + '」' + this.data.days + ' 天行程，并写入 ' + this.data.itemCount + ' 个安排。',
      confirmText: '创建',
      confirmColor: THEME.INK_GREEN,
      success: (res) => {
        if (!res.confirm) return;
        this.setData({ saving: true });
        api.trips.create({
          title: this.data.planTitle || (city + '行程'),
          city,
          start_date: this.data.startDate,
          end_date: this.endDate()
        })
          .then(trip => api.planner.apply(trip.id, this.data.plan).then(() => trip))
          .then((trip) => {
            invalidateTripCaches(trip.id);
            const app = getApp();
            if (app && app.globalData) app.globalData.currentTripId = String(trip.id);
            wx.showToast({ title: '行程已创建', icon: 'success' });
            setTimeout(() => {
              wx.redirectTo({ url: '/subpages/trip-detail/trip-detail?tripId=' + trip.id });
            }, 900);
          })
          .catch((err) => {
            this.setData({ saving: false });
            wx.showToast({ title: (err && err.message) || '保存失败，请重试', icon: 'none' });
          });
      }
    });
  },

  reset() {
    this.setData({ plan: [], planTitle: '', generated: false, editingPlan: false, dayCount: 0, itemCount: 0, source: '' });
  },

  toggleEditPlan() {
    this.setData({ editingPlan: !this.data.editingPlan });
  },

  removePlanItem(e) {
    const dayIdx = Number(e.currentTarget.dataset.day);
    const itemIdx = Number(e.currentTarget.dataset.item);
    let removedName = '';
    const plan = this.data.plan.map((d, i) => {
      if (i !== dayIdx) return d;
      const items = (d.items || []).slice();
      const removed = items.splice(itemIdx, 1)[0];
      if (removed && removed.name) removedName = removed.name;
      return Object.assign({}, d, { items });
    });
    const itemCount = plan.reduce((s, d) => s + ((d.items || []).length), 0);
    this.setData({ plan, itemCount });
    if (removedName) {
      wx.showToast({ title: '已移除「' + removedName + '」', icon: 'none' });
    }
  }
});
