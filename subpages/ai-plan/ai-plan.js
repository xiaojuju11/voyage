// AI 排行程 —— 借鉴开源 travel-road-sage 的「生成攻略」流程：
// 填偏好 → 生成结构化草稿 → 预览确认 → 一键导入时间轴。
// 与聊天助手的区别：这里输出可直接落库的 { 日期, 时间, 地点 } 结构，而不是一段文字。
//
// 三种模式：
//   trip  模式（?tripId=x）：为已有行程排日程，生成后「导入到行程」；
//   quick 模式（无参数）：只有目的地和天数也能用，「保存为新行程」一步建行程 + 导入；
//   parse 模式（?mode=parse）：粘贴攻略文本（小红书/抖音/公众号），自动解析成行程草案并保存。
const api = require('../../utils/api.js');
const { invalidateTripCaches } = require('../../utils/trip.js');
const { isoOf, offsetDay } = require('../../utils/date.js');
const THEME = require('../../utils/theme.js');

const PRESET_TEXTS = ['少走路', '亲子', '美食优先', '文艺打卡', '想看夜景'];
const SAMPLE_GUIDE_TEXT = [
  '成都 3 天 2 晚慢逛吃喝攻略',
  'Day 1：宽窄巷子 → 人民公园鹤鸣茶社 → 奎星楼街吃串串',
  'Day 2：',
  '08:30 大熊猫繁育研究基地',
  '12:30 建设路小吃街',
  '15:00 太古里春熙路',
  '19:00 九眼桥看夜景',
  'Day 3：武侯祠 → 锦里古街 → 返程',
  'Tips：熊猫基地建议早去，人均预算 1200 元'
].join('\n');

Page({
  data: {
    mode: 'quick',
    tripLoading: false,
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
    // quick / parse 模式专属
    cities: [],
    cityInput: '',
    guideText: '',
    days: 3,
    startDate: '',
    minDate: ''
  },

  onLoad(options) {
    const tripId = (options && options.tripId) || '';
    const modeOpt = (options && options.mode) || '';
    this._rawTripId = tripId;
    this.setData({ presets: PRESET_TEXTS.map(text => ({ text, on: false })), startDate: isoOf(offsetDay(1)), minDate: isoOf(offsetDay(0)) });
    this.loadCities();
    this.loadTripOptions(tripId);
    if (tripId) {
      this.setData({ mode: 'trip' });
      this.loadTrip(tripId);
    } else if (modeOpt === 'parse') {
      this.setData({ mode: 'parse' });
    } else {
      this.setData({ mode: 'quick' });
    }
  },

  loadTripOptions(activeId) {
    // 选择器和生成请求共用同一份行程，避免晚到的详情覆盖用户刚选的行程。
    this.optionsPromise = api.trips.list().then(list => {
      const trips = Array.isArray(list) ? list : [];
      const tripNames = trips.map(t => t.title || t.city || '未命名');
      const idx = trips.findIndex(t => String(t.id) === String(activeId));
      this.setData({ trips, tripNames, tripPickerIndex: Math.max(0, idx) });
      return trips;
    }).catch(() => null);
  },

  switchMode(e) {
    const mode = e.currentTarget.dataset.mode;
    if (mode === this.data.mode || this.data.loading || this.data.generated) return;
    this.setData({ mode, error: '', tripLoading: false });
    if (mode === 'trip') this.loadTrip(this._rawTripId);
  },

  onTripPick(e) {
    const picked = this.data.trips[Number(e.detail.value)];
    if (picked) this.loadTrip(picked.id);
  },

  async loadTrip(id) {
    const request = {};
    this.tripRequest = request;
    this.setData({ tripLoading: true, tripId: null, city: '', range: '', error: '' });
    const trips = await this.optionsPromise;
    if (request !== this.tripRequest || this.data.mode !== 'trip') return;
    const index = id && trips ? trips.findIndex(t => String(t.id) === String(id)) : 0;
    const trip = trips && trips[index];
    if (!trip) {
      if (trips && trips.length) this._rawTripId = String(id);
      this.setData({ tripLoading: false, error: !trips ? '未能读取行程，请重试' :
        (trips.length ? '原行程已不存在，请重新选择' : '还没有行程，请先选择「新建旅程」') });
      return;
    }
    this._rawTripId = String(trip.id);
    this.setData({
      tripId: this._rawTripId, tripPickerIndex: index, tripLoading: false,
      city: trip.city, range: trip.start_date + ' 至 ' + trip.end_date
    });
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

  onGuideText(e) {
    this.setData({ guideText: e.detail.value || '' });
  },

  fillSampleGuide() {
    this.setData({ guideText: SAMPLE_GUIDE_TEXT });
  },

  pasteGuideText() {
    if (typeof wx.getClipboardData !== 'function') return;
    wx.getClipboardData({
      success: (res) => {
        const text = String((res && res.data) || '').trim();
        if (!text) {
          wx.showToast({ title: '剪贴板为空', icon: 'none' });
          return;
        }
        this.setData({ guideText: text.slice(0, 4000) });
        wx.showToast({ title: '已粘贴剪贴板内容', icon: 'none' });
      },
      fail: () => wx.showToast({ title: '读取剪贴板失败', icon: 'none' })
    });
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
    if (!itemCount) return this.failPlan(new Error('没有生成安排，请换个偏好再试'));
    const patch = {
      plan,
      planTitle: (res && res.title) || '',
      dayCount: plan.length,
      itemCount,
      source: (res && res.source) || '',
      generated: true,
      editingPlan: false,
      loading: false
    };
    if (this.data.mode === 'parse') {
      if (res && res.city) patch.cityInput = res.city;
      patch.days = plan.length;
    }
    this.setData(patch);
    wx.pageScrollTo({ scrollTop: 0, duration: 180 });
  },

  failPlan(err) {
    this.setData({ loading: false, generated: !!this.data.plan.length, error: (err && err.message) || '生成失败，请稍后重试' });
  },

  async generate() {
    if (this.data.loading || this.data.saving || this.data.applying || this.data.tripLoading) return;
    wx.pageScrollTo({ scrollTop: 0, duration: 180 });

    if (this.data.mode === 'parse') {
      const text = (this.data.guideText || '').trim();
      if (text.length < 6) {
        wx.showToast({ title: '请粘贴至少 6 个字的攻略文本', icon: 'none' });
        return;
      }
      this.setData({ loading: true, error: '', generated: false });
      return api.planner.parse({
        text,
        start_date: this.data.startDate
      }).then(this.acceptPlan.bind(this)).catch(this.failPlan.bind(this));
    }

    if (this.data.mode === 'quick') {
      const city = (this.data.cityInput || '').trim();
      if (!city) {
        wx.showToast({ title: '先填目的地', icon: 'none' });
        return;
      }
      this.setData({ loading: true, error: '', generated: false });
      return api.planner.quick({
        city,
        days: this.data.days,
        start_date: this.data.startDate,
        preferences: (this.data.preferences || '').trim()
      }).then(this.acceptPlan.bind(this)).catch(this.failPlan.bind(this));
      return;
    }

    if (!this.data.tripId && this.data.trips.length) {
      wx.showToast({ title: '请先选择行程', icon: 'none' });
      return;
    }
    if (!this.data.tripId) {
      this.loadTripOptions(this._rawTripId);
      await this.loadTrip(this._rawTripId);
    }
    if (this.data.mode !== 'trip' || this.data.loading) return;
    if (!this.data.tripId) {
      if (!this.data.error) wx.showToast({ title: '没有可用行程', icon: 'none' });
      return;
    }
    this.setData({ loading: true, error: '', generated: false });
    return api.planner.generate(this.data.tripId, (this.data.preferences || '').trim())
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
      confirmColor: THEME.BRAND,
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

  // 新行程和安排由服务端在同一事务中保存。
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
      confirmColor: THEME.BRAND,
      success: (res) => {
        if (!res.confirm || this.data.saving) return;
        this.setData({ saving: true });
        api.planner.save({
          days: this.data.plan,
          title: this.data.planTitle || (city + '行程'),
          city,
          start_date: this.data.startDate,
          end_date: this.endDate()
        })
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
    if (this.data.saving || this.data.applying) return;
    wx.pageScrollTo({ scrollTop: 0, duration: 180 });
    this.setData({ error: '', plan: [], planTitle: '', generated: false, editingPlan: false, dayCount: 0, itemCount: 0, source: '' });
  },

  toggleEditPlan() {
    this.setData({ editingPlan: !this.data.editingPlan });
  },

  removePlanItem(e) {
    if (this.data.saving || this.data.applying) return;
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
