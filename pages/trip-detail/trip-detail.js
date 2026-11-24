// 当日计划 s05（含 s06 天气弹层 / s08 住宿弹层）—— Owner: ljy
// 静态还原阶段用本地假数据；接口就绪后把 TRIPS 换成 api.get('/trips/:id')，页面结构不变。

const IMG = '/pages/trips/assets/img/';

const TRIPS = {
  guiyang: {
    id: 'guiyang',
    name: '贵阳两日游',
    city: '贵阳',
    cover: IMG + 'hero_city.jpg',
    rangeText: '11月20日 – 11月21日',
    route: { from: '贵阳北站', to: '甲秀楼', duration: '25 分钟', distance: '10 公里' },
    stay: { name: '', meta: '贵阳市区 · 第 1 晚待添加' },
    days: [
      {
        key: 'd1', label: 'D1', date: '11.20', dateText: '11月20日',
        weather: { text: '小雨', temp: '11–16℃', rain: '白天降水概率 70%' },
        plans: [
          { time: '09:30–11:30', name: '甲秀楼', desc: '临河古楼', thumb: IMG + 'thumb_jiaxiu.jpg' },
          { time: '13:30–16:30', name: '青岩古镇', desc: '古镇街巷', thumb: IMG + 'thumb_qingyan.jpg' }
        ]
      },
      {
        key: 'd2', label: 'D2', date: '11.21', dateText: '11月21日',
        weather: { text: '多云', temp: '12–18℃', rain: '白天降水概率 20%' },
        plans: [
          { time: '09:00–11:00', name: '花溪公园', desc: '河畔散步', thumb: IMG + 'thumb_huaxi.jpg' },
          { time: '14:00–16:30', name: '黔灵山公园', desc: '山中湖景', thumb: IMG + 'thumb_qianling.jpg' }
        ]
      }
    ]
  },
  chengdu: {
    id: 'chengdu',
    name: '成都两日游',
    city: '成都',
    cover: IMG + 'hero_chengdu.jpg',
    rangeText: '12月19日 – 12月20日',
    route: { from: '成都东站', to: '宽窄巷子', duration: '32 分钟', distance: '8.6 公里' },
    stay: { name: '', meta: '成都市区 · 第 1 晚待添加' },
    days: [
      {
        key: 'd1', label: 'D1', date: '12.19', dateText: '12月19日',
        weather: { text: '阴', temp: '9–14℃', rain: '白天降水概率 30%' },
        plans: [
          { time: '10:00–12:00', name: '宽窄巷子', desc: '川西老街', thumb: IMG + 'thumb_qingyan.jpg' },
          { time: '14:30–16:30', name: '人民公园', desc: '茶馆河畔', thumb: IMG + 'thumb_huaxi.jpg' }
        ]
      },
      {
        key: 'd2', label: 'D2', date: '12.20', dateText: '12月20日',
        weather: { text: '多云', temp: '8–15℃', rain: '白天降水概率 15%' },
        plans: [
          { time: '09:00–12:00', name: '大熊猫繁育基地', desc: '山间园区', thumb: IMG + 'thumb_qianling.jpg' },
          { time: '15:00–17:30', name: '锦里古街', desc: '夜色街巷', thumb: IMG + 'thumb_qingyan.jpg' }
        ]
      }
    ]
  }
};

Page({
  data: {
    trip: null,
    dayIndex: 0,
    currentDay: null,
    weatherPick: 0,
    editing: false,
    sheet: '',
    stay: { name: '', meta: '' },
    stayForm: { name: '', address: '', phone: '', note: '' }
  },

  onLoad(options) {
    const tripId = (options && options.tripId) || 'guiyang';
    const trip = TRIPS[tripId] || TRIPS.guiyang;
    this.setData({
      trip,
      dayIndex: 0,
      currentDay: trip.days[0],
      weatherPick: 0,
      stay: Object.assign({}, trip.stay)
    });
    wx.setNavigationBarTitle({ title: trip.name });
  },

  noop() {},

  // ---------- D1 / D2 ----------
  onDay(e) {
    const index = Number(e.currentTarget.dataset.index);
    if (index === this.data.dayIndex) return;
    this.setData({
      dayIndex: index,
      currentDay: this.data.trip.days[index],
      weatherPick: index
    });
  },

  // ---------- 手动排序 ----------
  toggleEdit() {
    this.setData({ editing: !this.data.editing });
    if (!this.data.editing) {
      wx.showToast({ title: '顺序已更新', icon: 'none' });
    }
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
    const temp = plans[target];
    plans[target] = plans[index];
    plans[index] = temp;
    this.setData({ 'currentDay.plans': plans });
  },

  // ---------- 地点条目 ----------
  onPlan(e) {
    if (this.data.editing) return;
    const name = e.currentTarget.dataset.name;
    wx.navigateTo({ url: `/pages/spot-detail/spot-detail?name=${encodeURIComponent(name)}` });
  },

  // ---------- 天气弹层 s06 ----------
  openWeather() {
    this.setData({ sheet: 'weather', weatherPick: this.data.dayIndex });
  },

  pickWeather(e) {
    const index = Number(e.currentTarget.dataset.index);
    this.setData({
      weatherPick: index,
      dayIndex: index,
      currentDay: this.data.trip.days[index]
    });
  },

  // ---------- 住宿弹层 s08 ----------
  openStay() {
    const stay = this.data.stay;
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
    this.setData({ [`stayForm.${key}`]: e.detail.value });
  },

  saveStay() {
    const form = this.data.stayForm;
    const name = (form.name || '').trim();
    if (!name) {
      wx.showToast({ title: '请填写住宿名称', icon: 'none' });
      return;
    }
    const address = (form.address || '').trim();
    const meta = address ? `${address} · 第 1 晚` : `${this.data.trip.city}市区 · 第 1 晚`;
    this.setData({
      stay: { name, address, phone: form.phone, note: form.note, meta },
      sheet: ''
    });
    wx.showToast({ title: '住宿已保存', icon: 'none' });
  },

  closeSheet() {
    this.setData({ sheet: '' });
  },

  // ---------- 跨页跳转 ----------
  openRoute() {
    const route = this.data.trip.route;
    wx.navigateTo({
      url: `/pages/route/route?from=${encodeURIComponent(route.from)}&to=${encodeURIComponent(route.to)}&duration=${route.duration}&distance=${route.distance}`
    });
  },

  goBudget() {
    wx.navigateTo({ url: '/pages/budget/budget' });
  },

  goAssistant() {
    this.setData({ sheet: '' });
    wx.navigateTo({ url: '/pages/assistant/assistant' });
  }
});
