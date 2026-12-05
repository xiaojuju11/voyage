// 当日计划 s05（含 s06 天气弹层 / s08 住宿弹层）—— Owner: ljy
// 数据来源：GET /api/trips/:id + GET /api/trips/:id/days（api.trips.get / api.trips.days）。
// 先用本地兜底行程渲染首屏，接口返回后覆盖；接口不可用时保留兜底并提示，不白屏。
// 住宿走 api.stays（后端已落库），本地 storage 只作离线兜底，逻辑集中在 model.js。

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
    stayForm: { name: '', address: '', phone: '', note: '' },
    staySynced: true,
    categories: model.ADD_CATEGORIES,
    addForm: { time: '', name: '', category: '景点', note: '', duration: '60' },
    editingItemId: '',
    favPicks: [],
    saving: false,
    optimizing: false,
    shareCode: ''
  },

  onLoad(options) {
    const app = getApp();
    const tripId =
      (options && options.tripId) ||
      (app && app.globalData && app.globalData.currentTripId) ||
      model.DEFAULT_TRIP_ID;
    this.tripId = tripId;
    if (app && app.globalData && tripId && tripId !== model.DEFAULT_TRIP_ID) {
      app.globalData.currentTripId = tripId;
    }
    this.orderDirty = false;
    this.loadedOnce = false;

    this.setData({
      trip: {
        id: tripId,
        name: '正在读取行程…',
        city: '',
        rangeText: '请稍候',
        cover: model.DEFAULT_COVER,
        shareCode: '',
        days: []
      }
    });
    this.fetchDays(tripId);
  },

  onShow() {
    if (this.loadedOnce && this.tripId) {
      this.fetchDays(this.tripId);
    }
  },

  // ---------- 数据 ----------
  fetchDays(tripId) {
    Promise.all([api.trips.get(tripId).catch(() => null), api.trips.days(tripId)])
      .then((result) => {
        this.loadedOnce = true;
        const trip = model.buildTrip(tripId, result[0], result[1]);
        if (!trip.days.length) throw new Error('这个行程还没有每日安排');
        this.setData({ offline: false });
        this.applyTrip(trip, this.data.dayIndex);
        this.loadStay(trip);
        this.loadWeather(trip);
      })
      .catch((err) => {
        this.loadedOnce = true;
        this.setData({ offline: true });
        if (!this.data.trip || !this.data.trip.days || !this.data.trip.days.length) {
          this.applyTrip(model.getMockTrip(tripId));
        }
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

  // 用高德天气覆盖种子里的静态天气：只有接口返回的日期才覆盖，拿不到就保留原状。
  // 未配置 AMAP_KEY、城市无预报（如 4 天以外）都不会打扰用户。
  loadWeather(trip) {
    if (!trip || !trip.city) return;
    api.amap.weather(trip.city)
      .then((res) => {
        const casts = (res && res.casts) || [];
        if (!casts.length) return;
        const byDate = {};
        casts.forEach(c => { byDate[c.date] = c; });

        let hit = 0;
        const days = (trip.days || []).map(d => {
          const c = byDate[d.iso];
          if (!c) return d;
          hit += 1;
          const rain = c.nightWeather && c.nightWeather !== c.dayWeather ? '夜间' + c.nightWeather : '';
          return Object.assign({}, d, {
            weather: {
              text: c.dayWeather,
              temp: c.dayTemp + '~' + c.nightTemp + '℃',
              rain: rain
            }
          });
        });
        if (!hit) return;

        const idx = this.data.dayIndex;
        this.setData({
          trip: Object.assign({}, this.data.trip, { days }),
          currentDay: days[idx] || this.data.currentDay
        });
      })
      .catch(() => { /* 天气是增强项，失败静默，保留原有天气文案 */ });
  },

  applyTrip(trip, keepIndex) {
    const city = trip.city || '';
    const cached = model.readStayCache(trip.id, model.defaultStay(city));
    const total = trip.days.length;
    const index = total ? Math.min(Math.max(Number(keepIndex) || 0, 0), total - 1) : 0;
    const day = trip.days[index] || emptyDay();

    this.setData({
      trip,
      dayIndex: index,
      currentDay: day,
      weatherPick: index,
      editing: false,
      sheet: '',
      shareCode: trip.shareCode || '',
      stay: cached
    });
    wx.setNavigationBarTitle({ title: trip.name });
  },

  // 住宿：接口优先，失败沿用本地缓存（首屏先用缓存，避免闪烁）
  loadStay(trip) {
    model.fetchStay(trip.id, trip.city).then((stay) => {
      this.setData({ stay });
    });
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

  // ---------- 手动排序（完成调整时持久化到后端） ----------
  toggleEdit() {
    const editing = !this.data.editing;
    this.setData({ editing });
    if (editing || !this.orderDirty) return;

    this.orderDirty = false;
    const day = this.data.currentDay;
    const plans = (day && day.plans) || [];
    if (this.data.offline || !day || !day.id || !plans.length || plans.some(p => !p.id)) {
      wx.showToast({ title: '顺序已更新（仅本地）', icon: 'none' });
      return;
    }
    api.trips.saveDayOrder(day.id, plans.map(p => p.id))
      .then(() => {
        wx.showToast({ title: '顺序已保存', icon: 'success' });
      })
      .catch((err) => {
        wx.showToast({ title: (err && err.message) || '顺序保存失败，请重试', icon: 'none' });
      });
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
    this.orderDirty = true;
    this.setDayPlans(plans);
  },

  // 删除当天安排：写库 DELETE /api/items/:id，成功后从本地 plans 移除
  removePlan(e) {
    const index = Number(e.currentTarget.dataset.index);
    const plan = this.data.currentDay.plans[index];
    if (!plan) return;
    wx.showModal({
      title: '删除安排',
      content: '确定删除「' + plan.name + '」吗？删除后无法恢复。',
      confirmColor: '#c0392b',
      success: (res) => {
        if (!res.confirm) return;
        // 离线示例数据没有真实后端 id，只能本地移除并提示
        if (!plan.id || this.data.offline) {
          const plans = this.data.currentDay.plans.slice();
          plans.splice(index, 1);
          this.setDayPlans(plans);
          wx.showToast({ title: '已从示例移除（未连接后端）', icon: 'none' });
          return;
        }
        wx.showLoading({ title: '删除中…', mask: true });
        api.trips.removeItem(plan.id)
          .then(() => {
            const plans = this.data.currentDay.plans.slice();
            plans.splice(index, 1);
            this.setDayPlans(plans);
            wx.hideLoading();
            wx.showToast({ title: '已删除', icon: 'success' });
          })
          .catch(err => {
            wx.hideLoading();
            wx.showToast({ title: (err && err.message) || '删除失败', icon: 'none' });
          });
      }
    });
  },

  // 更新当前天的 plans（同步 currentDay 与 trip.days 两处引用）
  setDayPlans(plans) {
    const days = this.data.trip.days.slice();
    days[this.data.dayIndex] = Object.assign({}, days[this.data.dayIndex], { plans });
    this.setData({ 'trip.days': days, currentDay: days[this.data.dayIndex] });
  },

  // ---------- 一键优化当天路线 ----------
  // 后端用最近邻 + 2-opt 重排 sort_order，只改顺序不改内容；
  // 前端拿到新顺序后按 id 映射回现有 plans（保留缩略图/图标等展示字段），不整页重取。
  async optimizeDay() {
    if (this.data.optimizing) return;
    const day = this.data.currentDay;
    if (!day || !day.id || !(day.plans || []).length) {
      wx.showToast({ title: '当天还没有安排', icon: 'none' });
      return;
    }

    this.setData({ optimizing: true });
    try {
      const r = await api.trips.reorderDay(day.id);
      const plans = this.data.currentDay.plans || [];
      const byId = {};
      plans.forEach(p => { byId[String(p.id)] = p; });
      const next = (r.items || []).map(it => byId[String(it.id)]).filter(Boolean);

      if (next.length !== plans.length) {
        // 除了顺序还有增删（多端同时操作），整页重取更稳
        await this.fetchDays(this.data.trip.id);
      } else {
        const days = this.data.trip.days.slice();
        days[this.data.dayIndex] = Object.assign({}, day, { plans: next });
        this.setData({ 'trip.days': days, currentDay: days[this.data.dayIndex] });
      }
      this.setData({ optimizing: false });

      if (!r.changed) {
        wx.showToast({ title: '现在的顺序已经很顺了', icon: 'none' });
      } else if (r.saved >= 0.1) {
        wx.showToast({ title: '顺路排完，少走 ' + r.saved + ' 公里', icon: 'none' });
      } else {
        wx.showToast({ title: '已按就近原则重排', icon: 'none' });
      }
    } catch (err) {
      this.setData({ optimizing: false });
      wx.showToast({ title: err.message || '优化失败，请稍后重试', icon: 'none' });
    }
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
    if (this.data.saving) return;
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
      lat: this.data.stay.lat || 0,
      lng: this.data.stay.lng || 0,
      meta: address ? address + ' · 第 1 晚' : city + '市区 · 第 1 晚'
    };

    this.setData({ saving: true });
    model.persistStay(this.tripId, stay).then((result) => {
      this.setData({
        stay: result.stay,
        staySynced: result.synced,
        sheet: '',
        saving: false
      });
      wx.showToast({
        title: result.synced ? '住宿已保存' : '已存在本地，后端未连接',
        icon: 'none'
      });
    });
  },

  deleteStay() {
    if (this.data.saving) return;
    wx.showModal({
      title: '清空住宿',
      content: '确定清除本次行程的住宿记录吗？',
      confirmColor: '#c0392b',
      success: (res) => {
        if (!res.confirm) return;
        this.setData({ saving: true });
        model.deleteStay(this.tripId, this.data.trip.city || '').then((result) => {
          this.setData({
            stay: result.stay,
            staySynced: result.synced,
            sheet: '',
            saving: false
          });
          wx.showToast({ title: result.synced ? '已清空住宿' : '已从本地清空', icon: 'none' });
        });
      }
    });
  },

  // ---------- 新增/编辑时间轴项 ----------
  loadFavPicks() {
    if (this.data.offline || this.favPicksLoaded) return;
    this.favPicksLoaded = true;
    api.spots.favorites({ limit: 8 })
      .then((res) => {
        const rows = Array.isArray(res) ? res : (res && res.list) || [];
        const favPicks = rows
          .filter(r => r && (r.spot_name || r.name))
          .map(r => ({
            name: r.spot_name || r.name,
            category: model.ADD_CATEGORIES.indexOf(r.spot_category) >= 0 ? r.spot_category : '景点',
            note: r.note || r.city || ''
          }));
        this.setData({ favPicks });
      })
      .catch(() => {});
  },

  openAdd() {
    const day = this.data.currentDay;
    const dayId = day && day.id;
    if (!dayId) {
      wx.showToast({ title: '当前为示例数据，连上后端后即可新增', icon: 'none' });
      return;
    }
    this.loadFavPicks();
    this.setData({
      sheet: 'add',
      editingItemId: '',
      addForm: { time: '', name: '', category: model.ADD_CATEGORIES[0], note: '', duration: '60' }
    });
  },

  openEditItem(e) {
    const index = Number(e.currentTarget.dataset.index);
    const plan = this.data.currentDay.plans[index];
    if (!plan) return;
    if (!plan.id || this.data.offline) {
      wx.showToast({ title: '示例安排不可编辑，连接后端后可操作', icon: 'none' });
      return;
    }
    const cat = model.ADD_CATEGORIES.indexOf(plan.category) >= 0 ? plan.category : model.ADD_CATEGORIES[0];
    this.setData({
      sheet: 'add',
      editingItemId: String(plan.id),
      addForm: {
        time: plan.time || '',
        name: plan.name || '',
        category: cat,
        note: plan.rawNote || '',
        duration: (plan.duration || '').replace(/分钟$/, '')
      }
    });
  },

  pickFavSpot(e) {
    const idx = Number(e.currentTarget.dataset.index);
    const fav = this.data.favPicks[idx];
    if (!fav) return;
    this.setData({
      'addForm.name': fav.name,
      'addForm.category': fav.category,
      'addForm.note': this.data.addForm.note || fav.note
    });
  },

  onAddInput(e) {
    const key = e.currentTarget.dataset.key;
    this.setData({ ['addForm.' + key]: e.detail.value });
  },

  pickCategory(e) {
    this.setData({ 'addForm.category': e.currentTarget.dataset.key });
  },

  saveAdd() {
    if (this.data.saving) return;
    const day = this.data.currentDay;
    if (!day || !day.id) {
      wx.showToast({ title: '示例数据不能保存', icon: 'none' });
      return;
    }
    const built = model.buildItemPayload(this.data.addForm);
    if (built.error) {
      wx.showToast({ title: built.error, icon: 'none' });
      return;
    }

    const editId = this.data.editingItemId;
    this.setData({ saving: true });
    const req = editId
      ? api.trips.updateItem(editId, built.payload)
      : api.trips.addItem(day.id, built.payload);

    req
      .then(() => {
        this.setData({ saving: false, sheet: '', editingItemId: '' });
        wx.showToast({ title: editId ? '已更新安排' : '已添加安排', icon: 'none' });
        this.fetchDays(this.tripId);
      })
      .catch((err) => {
        this.setData({ saving: false });
        wx.showToast({
          title: (err && err.message) || '保存失败，请检查后端',
          icon: 'none'
        });
      });
  },

  closeSheet() {
    this.setData({ sheet: '' });
  },

  // ---------- 跨页跳转 ----------
  // AI 排行程：生成草稿后预览，确认再导入（不直接改当前数据）
  openAiPlan() {
    const id = this.tripId || '';
    wx.navigateTo({
      url: '/pages/ai-plan/ai-plan' + (id ? '?tripId=' + id : '')
    });
  },

  openRoute() {
    const trip = this.data.trip;
    const route = trip.route || {};
    const day = this.data.currentDay || {};
    const plans = day.plans || [];
    const last = plans[plans.length - 1];
    const lat = route.lat || (last && last.lat) || 0;
    const lng = route.lng || (last && last.lng) || 0;

    const query = [
      'tripId=' + encodeURIComponent(this.tripId || ''),
      'dayId=' + encodeURIComponent(day.id || ''),
      'from=' + encodeURIComponent(route.from || ''),
      'to=' + encodeURIComponent(route.to || ''),
      'city=' + encodeURIComponent(trip.city || ''),
      'duration=' + encodeURIComponent(route.duration || ''),
      'distance=' + encodeURIComponent(route.distance || ''),
      'lat=' + lat,
      'lng=' + lng
    ].join('&');

    wx.navigateTo({ url: '/pages/route/route?' + query });
  },

  goBudget() {
    const q = this.tripId && !this.data.offline ? '?tripId=' + encodeURIComponent(this.tripId) : '';
    wx.navigateTo({ url: '/pages/budget/budget' + q });
  },

  goAssistant() {
    this.setData({ sheet: '' });
    const q = this.tripId && !this.data.offline ? '?tripId=' + encodeURIComponent(this.tripId) : '';
    wx.navigateTo({ url: '/pages/assistant/assistant' + q });
  },

  editTrip() {
    if (!this.tripId || this.data.offline) {
      wx.showToast({ title: '示例行程不可编辑', icon: 'none' });
      return;
    }
    wx.navigateTo({ url: '/pages/trip-edit/trip-edit?tripId=' + encodeURIComponent(this.tripId) });
  },

  // ---------- 只读分享 ----------
  // 开启后由「右上角 ···」转发，好友打开的是 /pages/share/share?code=xxx（免登录、脱敏）
  async openShare() {
    if (this.sharingLoading) return;
    const trip = this.data.trip;
    if (!trip || !trip.id) {
      wx.showToast({ title: '行程还在加载中', icon: 'none' });
      return;
    }

    this.sharingLoading = true;
    try {
      const r = await api.trips.share(trip.id);
      this.setData({ shareCode: r.share_code });
      wx.showShareMenu({ menus: ['shareAppMessage'] });
      wx.showModal({
        title: r.reused ? '分享链接已就绪' : '分享已开启',
        content: '点右上角「···」转发给朋友。对方看到的是只读版本：只有日程，没有账本、备忘和清单。',
        showCancel: false,
        confirmText: '知道了'
      });
    } catch (err) {
      wx.showToast({ title: err.message || '分享开启失败', icon: 'none' });
    } finally {
      this.sharingLoading = false;
    }
  },

  // 关闭分享：旧链接立即失效。二次确认防误触
  revokeShare() {
    if (this.revokingShare) return;
    const trip = this.data.trip;
    if (!trip || !trip.id) return;
    wx.showModal({
      title: '关闭分享',
      content: '关闭后，已经发出去的链接和海报二维码会立即失效，对方将无法再查看。确定关闭？',
      confirmColor: '#c0392b',
      success: (res) => {
        if (!res.confirm) return;
        this.revokingShare = true;
        api.trips.revokeShare(trip.id)
          .then(() => {
            this.setData({ shareCode: '' });
            wx.showToast({ title: '分享已关闭', icon: 'success' });
          })
          .catch(err => wx.showToast({ title: (err && err.message) || '关闭失败', icon: 'none' }))
          .then(() => { this.revokingShare = false; });
      }
    });
  },

  // 生成海报：还没开分享就顺手开掉，再进海报页（不打断用户去点弹窗）
  async openPoster() {
    const trip = this.data.trip;
    if (!trip || !trip.id) {
      wx.showToast({ title: '行程还在加载中', icon: 'none' });
      return;
    }

    let code = this.data.shareCode;
    if (!code) {
      wx.showLoading({ title: '准备海报…', mask: true });
      try {
        const r = await api.trips.share(trip.id);
        code = r.share_code;
        this.setData({ shareCode: code });
        wx.showShareMenu({ menus: ['shareAppMessage'] });
      } catch (err) {
        wx.hideLoading();
        wx.showToast({ title: err.message || '分享开启失败', icon: 'none' });
        return;
      }
      wx.hideLoading();
    }

    wx.navigateTo({ url: '/pages/share-poster/share-poster?code=' + code });
  },

  // 删除行程：级联删掉 days/items/账目/清单等（后端 ON DELETE CASCADE），二次确认
  deleteTrip() {
    if (this.deletingTrip) return;
    const trip = this.data.trip;
    if (!trip || !trip.id || this.data.offline) {
      wx.showToast({ title: '示例行程不可删除', icon: 'none' });
      return;
    }
    wx.showModal({
      title: '删除行程',
      content: '「' + (trip.name || '这个行程') + '」及其中所有日程、账目、清单都会被删除，无法恢复。确定删除？',
      confirmColor: '#c0392b',
      success: (res) => {
        if (!res.confirm) return;
        this.deletingTrip = true;
        wx.showLoading({ title: '删除中…', mask: true });
        api.trips.remove(trip.id)
          .then(() => {
            // 清掉首页/日历等处的「当前行程」引用，避免指向已删行程
            const app = getApp();
            if (app && app.globalData) app.globalData.currentTripId = null;
            wx.hideLoading();
            wx.showToast({ title: '已删除', icon: 'success' });
            setTimeout(() => wx.switchTab({ url: '/pages/trips/trips' }), 800);
          })
          .catch(err => {
            this.deletingTrip = false;
            wx.hideLoading();
            wx.showToast({ title: (err && err.message) || '删除失败', icon: 'none' });
          });
      }
    });
  },

  // 转发卡片：带上分享码，好友点开直接进只读页；没开启分享就退回首页
  onShareAppMessage() {
    const trip = this.data.trip || {};
    const code = this.data.shareCode;
    return {
      title: trip.name ? trip.name + ' · 旅行计划' : '我的旅行计划',
      path: code ? '/pages/share/share?code=' + code : '/pages/index/index'
    };
  }
});
