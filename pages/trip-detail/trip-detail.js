// 当日计划 s05（含 s06 天气弹层 / s08 住宿弹层）—— Owner: ljy
// 数据来源：GET /api/trips/:id + GET /api/trips/:id/days（api.trips.get / api.trips.days）。
// 先用本地兜底行程渲染首屏，接口返回后覆盖；接口不可用时保留兜底并提示，不白屏。
// 住宿暂无后端接口，按行程 id 存本地 storage（pages/trip-detail/model.js）。

const api = require('../../utils/api.js');
const model = require('./model.js');

function emptyDay() {
  return {
    key: 'd1',
    id: '',
    label: 'D1',
    date: '',
    dateText: '待安排',
    weather: { text: '天气待更新', temp: '—', rain: '' },
    route: { from: '', to: '', duration: '', distance: '', lat: 0, lng: 0 },
    plans: []
  };
}

Page({
  data: {
    trip: null,
    dayIndex: 0,
    currentDay: emptyDay(),
    weatherPick: 0,
    editing: false,
    sheet: '',
    offline: false,
    stay: { name: '', meta: '' },
    stayForm: { name: '', address: '', phone: '', note: '' }
  },

  onLoad(options) {
    const app = getApp();
    const tripId =
      (options && options.tripId) ||
      (app && app.globalData && app.globalData.currentTripId) ||
      model.DEFAULT_TRIP_ID;
    this.tripId = tripId;

    // 兜底数据先上屏（离线也有内容），随后用接口数据覆盖
    this.applyTrip(model.getMockTrip(tripId));
    this.fetchDays(tripId);
  },

  // ---------- 数据 ----------
  fetchDays(tripId) {
    Promise.all([api.trips.get(tripId).catch(() => null), api.trips.days(tripId)])
      .then((result) => {
        const trip = model.buildTrip(tripId, result[0], result[1]);
        if (!trip.days.length) throw new Error('这个行程还没有每日安排');
        this.setData({ offline: false });
        this.applyTrip(trip);
      })
      .catch((err) => {
        this.setData({ offline: true });
        wx.showToast({
          title: (err && err.message) || '接口未连接，当前展示示例行程',
          icon: 'none'
        });
      });
  },

  retry() {
    this.setData({ offline: false });
    this.fetchDays(this.tripId);
  },

  applyTrip(trip) {
    const city = trip.city || '';
    const saved = model.getStay(trip.id, model.defaultStay(city));
    const firstDay = trip.days[0] || emptyDay();

    this.setData({
      trip,
      dayIndex: 0,
      currentDay: firstDay,
      weatherPick: 0,
      editing: false,
      sheet: '',
      stay: saved
    });
    wx.setNavigationBarTitle({ title: trip.name });
  },

  noop() {},

  // ---------- D1 / D2 ... ----------
  onDay(e) {
    const index = Number(e.currentTarget.dataset.index);
    if (index === this.data.dayIndex) return;
    const day = this.data.trip.days[index];
    if (!day) return;
    this.setData({ dayIndex: index, currentDay: day, weatherPick: index });
  },

  // ---------- 手动排序（本地调整，不写库） ----------
  toggleEdit() {
    const editing = !this.data.editing;
    this.setData({ editing });
    if (!editing) wx.showToast({ title: '顺序已更新（仅本地）', icon: 'none' });
  },

  movePlan(e) {
    const index = Number(e.currentTarget.dataset.index);
    const dir = Number(e.currentTarget.dataset.dir);
    const plans = this.data.currentDay.plans.slice();
    const target = index + dir;
    if (target < 0 || target >= plans.length) {
      wx.showToast({ title: '已经到边界啦', icon: 'none' });
      return;
    }
    const current = plans[index];
    plans[index] = plans[target];
    plans[target] = current;
    this.setData({ 'currentDay.plans': plans });
  },

  // ---------- 地点条目 ----------
  onPlan(e) {
    if (this.data.editing) return;
    const name = e.currentTarget.dataset.name;
    wx.navigateTo({ url: '/pages/spot-detail/spot-detail?name=' + encodeURIComponent(name) });
  },

  // ---------- 天气弹层 s06 ----------
  openWeather() {
    this.setData({ sheet: 'weather', weatherPick: this.data.dayIndex });
  },

  pickWeather(e) {
    const index = Number(e.currentTarget.dataset.index);
    const day = this.data.trip.days[index];
    if (!day) return;
    this.setData({ weatherPick: index, dayIndex: index, currentDay: day });
  },

  // ---------- 住宿弹层 s08 ----------
  openStay() {
    const stay = this.data.stay || {};
    this.setData({
      sheet: 'stay',
      stayForm: {
        name: stay.name || '',
        address: stay.address || '',
        phone: stay.phone || '',
        note: stay.note || ''
      }
    });
  },

  onStayInput(e) {
    const key = e.currentTarget.dataset.key;
    this.setData({ ['stayForm.' + key]: e.detail.value });
  },

  saveStay() {
    const form = this.data.stayForm;
    const name = (form.name || '').trim();
    if (!name) {
      wx.showToast({ title: '请填写住宿名称', icon: 'none' });
      return;
    }
    const city = this.data.trip.city || '';
    const address = (form.address || '').trim();
    const stay = {
      name,
      address,
      phone: (form.phone || '').trim(),
      note: (form.note || '').trim(),
      meta: address ? address + ' · 第 1 晚' : city + '市区 · 第 1 晚'
    };
    model.saveStay(this.tripId, stay);
    this.setData({ stay, sheet: '' });
    wx.showToast({ title: '住宿已保存', icon: 'none' });
  },

  closeSheet() {
    this.setData({ sheet: '' });
  },

  // ---------- 跨页跳转 ----------
  openRoute() {
    const trip = this.data.trip;
    const route = trip.route || {};
    const plans = this.data.currentDay.plans || [];
    const last = plans[plans.length - 1];
    const lat = route.lat || (last && last.lat) || 0;
    const lng = route.lng || (last && last.lng) || 0;

    const query = [
      'from=' + encodeURIComponent(route.from || ''),
      'to=' + encodeURIComponent(route.to || ''),
      'duration=' + encodeURIComponent(route.duration || ''),
      'distance=' + encodeURIComponent(route.distance || ''),
      'lat=' + lat,
      'lng=' + lng
    ].join('&');

    wx.navigateTo({ url: '/pages/route/route?' + query });
  },

  goBudget() {
    wx.navigateTo({ url: '/pages/budget/budget' });
  },

  goAssistant() {
    this.setData({ sheet: '' });
    wx.navigateTo({ url: '/pages/assistant/assistant' });
  }
});
