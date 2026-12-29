// 当日计划 s05（含 s06 天气弹层 / s08 住宿弹层）—— Owner: ljy
// 数据来源：GET /api/trips/:id + GET /api/trips/:id/days（api.trips.get / api.trips.days）。
// 离线仅读取本机缓存的真实行程数据；无行程或未连接且无缓存时展示引导态/重试态，绝不展示写死假行程。

const api = require('../../utils/api.js');
const { mapLimit } = require('../../utils/pool.js');
const nav = require('../../utils/nav.js');
const { imageToDataUrl } = require('../../utils/image.js');
const { resolveCurrentTrip, invalidateTripCaches } = require('../../utils/trip.js');
const THEME = require('../../utils/theme.js');
const model = require('./model.js');

function emptyDay() {
  return {
    key: 'd1',
    id: '',
    label: 'D1',
    date: '',
    dateText: '待安排',
    weather: { text: '天气待更新', temp: '—', rain: '' },
    route: { from: '', to: '', summary: '', stopCount: 0, duration: '', distance: '', lat: 0, lng: 0 },
    plans: []
  };
}

function routeSignature(day) {
  return day.key + ':' + day.plans.map(p => p.lat + ',' + p.lng).join('|');
}

function formatDurationText(sec) {
  const s = Math.round(Number(sec) || 0);
  if (!s) return '';
  if (s >= 3600) {
    const h = Math.floor(s / 3600);
    const m = Math.round((s % 3600) / 60);
    return m ? h + ' 小时 ' + m + ' 分钟' : h + ' 小时';
  }
  return Math.max(1, Math.round(s / 60)) + ' 分钟';
}

function formatDistanceText(meters) {
  const m = Number(meters) || 0;
  if (!m) return '';
  return m >= 1000 ? (Math.round((m / 1000) * 10) / 10) + ' 公里' : Math.round(m) + ' 米';
}

Page({
  data: {
    loading: true,
    noTrip: false,
    loadError: '',
    trip: null,
    dayIndex: 0,
    detailPanel: 'schedule',
    currentDay: emptyDay(),
    weatherPick: 0,
    weatherLive: false,
    editing: false,
    sheet: '',
    offline: false,
    stay: { name: '', meta: '' },
    staySpanText: '',
    stayForm: { name: '', address: '', phone: '', note: '' },
    staySynced: true,
    categories: model.ADD_CATEGORIES,
    addForm: { time: '', name: '', category: '景点', note: '', duration: '60', images: [] },
    uploadingImages: false,
    dragIndex: -1,
    editingItemId: '',
    favPicks: [],
    saving: false,
    optimizing: false,
    shareCode: '',
    isPublic: false,
    publishing: false,

    // ===== py新增data字段 start =====
    nextItem: null,
    showCheckinSheet: false,
    sheetMode: "checkin", // checkin | day-summary
    currentOperateItemId: null
    // ===== py新增data字段 end =====
  },

  onLoad(options) {
    const app = getApp();
    const rawId =
      (options && options.tripId) ||
      (app && app.globalData && app.globalData.currentTripId) ||
      '';
    this.tripId = rawId ? String(rawId) : '';
    if (app && app.globalData && this.tripId) {
      app.globalData.currentTripId = this.tripId;
    }
    this.orderDirty = false;
    this.loadedOnce = false;
    this.routeCache = {};
    this.weatherCooldownUntil = 0;
    this.routeCooldownUntil = 0;

    if (this.tripId) {
      const cached = model.readTripCache(this.tripId);
      if (cached) {
        this._lastTripSig = JSON.stringify([cached.rawTrip, cached.rawDays || []]);
        const trip = model.buildTrip(this.tripId, cached.rawTrip, cached.rawDays);
        this.applyTrip(trip, 0, { loading: false, noTrip: false, loadError: '' });
      }
    }

    this.initLoad();
  },

  onShow() {
    if (this.loadedOnce && this.tripId) {
      this.fetchDays(this.tripId);
    } else if (this.loadedOnce && !this.tripId) {
      this.initLoad();
    }
  },

  async initLoad() {
    if (this.tripId) {
      this.fetchDays(this.tripId);
      return;
    }
    this.setData({ loading: true, noTrip: false, loadError: '' });
    try {
      const { tid } = await resolveCurrentTrip('', '');
      if (!tid) {
        this.loadedOnce = true;
        this.setData({ loading: false, noTrip: true, offline: false, trip: null });
        return;
      }
      this.tripId = String(tid);
      this.fetchDays(this.tripId);
    } catch (err) {
      this.loadedOnce = true;
      this.setData({
        loading: false,
        offline: true,
        loadError: (err && err.message) || '接口未连接，暂无法读取行程'
      });
    }
  },

  // ---------- 数据 ----------
  fetchDays(tripId) {
    const request = {};
    this.dayRequest = request;
    if (!this.data.trip) {
      this.setData({ loading: true, loadError: '', noTrip: false });
    }
    return Promise.all([api.trips.get(tripId), api.trips.days(tripId)])
      .then((result) => {
        if (request !== this.dayRequest) return;
        this.loadedOnce = true;
        const rawTrip = result[0];
        const rawDays = Array.isArray(result[1]) ? result[1] : [];
        if (!rawTrip) throw new Error('行程不存在');

        const sig = JSON.stringify([rawTrip, rawDays]);
        const needHydrate = sig !== this._lastTripSig || this.data.loading || this.data.offline || this.data.noTrip || this.data.loadError;
        let trip = this.data.trip;
        if (needHydrate) {
          this._lastTripSig = sig;
          trip = model.buildTrip(tripId, rawTrip, rawDays);
          this.applyTrip(trip, this.data.dayIndex, {
            loading: false,
            noTrip: false,
            loadError: '',
            offline: false,
            weatherLive: false
          });
          model.writeTripCache(tripId, rawTrip, rawDays);
        } else if (this.pendingDayId && trip) {
          const nextIdx = this.resolveDayIndex(trip, this.data.dayIndex);
          if (nextIdx !== this.data.dayIndex && trip.days[nextIdx]) {
            this.setData({ dayIndex: nextIdx, currentDay: trip.days[nextIdx], weatherPick: nextIdx });
          }
        }
        this.loadStay(trip);
        this.loadWeather(trip);
        this.loadDayRouteMeta(this.data.dayIndex);

        // ===== py：数据加载完成后，计算下一步待打卡站点 =====
        const currentDayPlans = (this.data.currentDay && this.data.currentDay.plans) || [];
        const next = this.calcNextItem(currentDayPlans);
        this.setData({ nextItem: next });

      })
      .catch((err) => {
        if (request !== this.dayRequest) return;
        this.loadedOnce = true;
        if (err && err.status === 404) {
          invalidateTripCaches(tripId);
          const app = getApp();
          if (app && app.globalData && String(app.globalData.currentTripId || '') === String(tripId)) {
            app.globalData.currentTripId = null;
          }
          this.setData({ loading: false, noTrip: true, offline: false, trip: null, loadError: '' });
          return;
        }
        const cached = model.readTripCache(tripId);
        if (cached) {
          const trip = model.buildTrip(tripId, cached.rawTrip, cached.rawDays);
          this.applyTrip(trip, this.data.dayIndex, { loading: false, noTrip: false, loadError: '', offline: true });
          wx.showToast({
            title: (err && err.message) || '接口未连接，当前展示本地缓存',
            icon: 'none'
          });
          return;
        }
        this.setData({
          loading: false,
          offline: true,
          trip: null,
          loadError: (err && err.message) || '接口未连接，暂无法读取行程'
        });
      });
  },

  retry() {
    if (typeof api.clearCache === 'function') api.clearCache(true);
    this.weatherCooldownUntil = 0;
    this.routeCooldownUntil = 0;
    this.setData({ offline: false, loadError: '' });
    if (this.tripId) this.fetchDays(this.tripId);
    else this.initLoad();
  },

  goCreate() {
    nav.navigateTo({ url: '/subpages/trip-edit/trip-edit' });
  },

  goTrips() {
    nav.switchTab({ url: '/pages/trips/trips' });
  },

  // 用高德天气覆盖行程对应日期的天气：基于最新 this.data.trip 合并，避免覆盖并发加载的路线耗时
  loadWeather(trip) {
    if (!trip || !trip.city || Date.now() < (this.weatherCooldownUntil || 0)) return;
    const reqTripId = String(trip.id);
    api.amap.weather(trip.city)
      .then((res) => {
        const casts = (res && res.casts) || [];
        if (!casts.length) return;
        const latestTrip = this.data.trip;
        if (!latestTrip || String(latestTrip.id) !== reqTripId) return;

        const byDate = {};
        casts.forEach(c => { byDate[c.date] = c; });

        let hit = 0;
        const days = (latestTrip.days || []).map(d => {
          const c = byDate[d.iso];
          if (!c) return d;
          hit += 1;
          const rain = c.nightWeather && c.nightWeather !== c.dayWeather ? '夜间' + c.nightWeather : '';
          return Object.assign({}, d, {
            weather: {
              text: c.dayWeather,
              temp: [c.dayTemp, c.nightTemp].every(t => t != null && t !== '')
                ? c.dayTemp + '~' + c.nightTemp + '℃' : '',
              rain: rain
            }
          });
        });
        if (!hit) return;

        const idx = this.data.dayIndex;
        this.setData({
          weatherLive: true,
          'trip.days': days,
          currentDay: days[idx] || this.data.currentDay
        });
      })
      .catch(() => {
        this.weatherCooldownUntil = Date.now() + 60000;
      });
  },

  // 按当前选中天数动态计算高德驾车距离与耗时
  loadDayRouteMeta(index) {
    const trip = this.data.trip;
    if (!trip || !Array.isArray(trip.days)) return;
    const day = trip.days[index];
    if (!day) return;
    const stops = day.plans || [];
    // 交通说明（轮渡/返程）与缺坐标的条目不计入导航点，避免一条缺坐标就把整天降级。
    // 驾车估算最多支持 12 段，超过就走直线距离。
    const navStops = model.navStops(stops);
    if (navStops.length < 2 || navStops.length > 12) return;

    const sig = routeSignature(day);
    if (this.routeCache[sig]) {
      this.applyDayRouteMeta(index, this.routeCache[sig]);
      return;
    }
    if (Date.now() < (this.routeCooldownUntil || 0)) return;

    const pairs = navStops.slice(0, -1).map((s, i) => [s, navStops[i + 1]]);
    mapLimit(pairs, 2, ([a, b]) =>
      api.amap.direction(a.lng + ',' + a.lat, b.lng + ',' + b.lat, 'driving').catch(() => null)
    ).then((results) => {
      let totalSec = 0;
      let totalMeters = 0;
      let valid = 0;
      const legMeters = results.map(res => {
        const path = res && res.paths && res.paths[0];
        if (!path || !(Number(path.duration) > 0) || !(Number(path.distance) > 0)) return 0;
        valid += 1;
        totalSec += Number(path.duration || 0);
        totalMeters += Number(path.distance || 0);
        return Number(path.distance || 0);
      });
      if (!valid) {
        this.routeCooldownUntil = Date.now() + 60000;
        return;
      }
      const meta = {
        duration: valid === pairs.length ? formatDurationText(totalSec) : '',
        distance: valid === pairs.length ? formatDistanceText(totalMeters) : '',
        legMeters
      };
      this.routeCache[sig] = meta;
      // 请求发出后若已增删或重排地点，丢弃旧顺序的估算。
      const latest = this.data.trip && this.data.trip.days[index];
      if (!latest || routeSignature(latest) !== sig) return;
      this.applyDayRouteMeta(index, meta);
    }).catch(() => {
      this.routeCooldownUntil = Date.now() + 60000;
    });
  },

  applyDayRouteMeta(index, meta) {
    const trip = this.data.trip;
    if (!trip || !trip.days || !trip.days[index]) return;
    const day = trip.days[index];
    const nextRoute = Object.assign({}, day.route, {
      duration: meta.duration || day.route.duration,
      distance: meta.distance || day.route.distance
    });
    const legMeters = Array.isArray(meta.legMeters) ? meta.legMeters : [];
    // legMeters 按「导航点」顺序存储，这里要还原到 plans 的真实下标上（跳过交通说明与缺坐标条目）
    let nextPlans = day.plans;
    if (legMeters.length) {
      let k = 0;
      nextPlans = model.attachPlanGaps((day.plans || []).map(p => {
        if (!model.isNavStop(p)) return p;
        const meters = Number(legMeters[k]) > 0 ? Number(legMeters[k]) : 0;
        k += 1;
        return p.roadMeters === meters ? p : Object.assign({}, p, { roadMeters: meters });
      }));
    }
    const patch = {
      ['trip.days[' + index + '].route']: nextRoute,
      ['trip.days[' + index + '].plans']: nextPlans
    };
    if (this.data.dayIndex === index) {
      patch['currentDay.route'] = nextRoute;
      patch['currentDay.plans'] = nextPlans;
    }
    this.setData(patch);
  },

  staySpanOf(days) {
    const count = Array.isArray(days) ? days.length : 0;
    const nights = Math.max(0, count - 1);
    return { nights, text: nights > 0 ? '共 ' + nights + ' 晚' : '当日住宿' };
  },

  resolveDayIndex(trip, keepIndex) {
    const days = (trip && trip.days) || [];
    if (!days.length) return 0;
    if (this.pendingDayId) {
      const target = String(this.pendingDayId);
      const found = days.findIndex(d => String(d.id) === target);
      this.pendingDayId = '';
      if (found >= 0) return found;
    }
    return Math.min(Math.max(Number(keepIndex) || 0, 0), days.length - 1);
  },

  applyTrip(trip, keepIndex, extra) {
    const city = trip.city || '';
    const span = this.staySpanOf(trip.days);
    const cached = model.readStayCache(trip.id, model.defaultStay(city, span.nights));
    const index = this.resolveDayIndex(trip, keepIndex);
    const day = trip.days[index] || emptyDay();
    const shareCode = trip.shareCode || '';

    this.setData(Object.assign({
      trip,
      dayIndex: index,
      currentDay: day,
      weatherPick: index,
      editing: false,
      sheet: '',
      shareCode,
      isPublic: !!trip.isPublic,
      stay: cached,
      staySpanText: span.text
    }, extra || {}));
    wx.setNavigationBarTitle({ title: trip.name });
    if (shareCode) {
      if (typeof wx.showShareMenu === 'function') wx.showShareMenu({ menus: ['shareAppMessage'] });
    } else if (typeof wx.hideShareMenu === 'function') {
      wx.hideShareMenu({ menus: ['shareAppMessage'] });
    }
  },

  // 住宿：接口优先，失败沿用本地缓存
  loadStay(trip) {
    const span = this.staySpanOf(trip.days);
    model.fetchStay(trip.id, trip.city, span.nights).then((stay) => {
      const cur = this.data.stay || {};
      if (cur.name === stay.name && cur.meta === stay.meta) return;
      this.setData({ stay });
    });
  },

  noop() {},

  // ---------- D1 / D2 ... ----------
  onDay(e) {
    if (this.data.editing || this.orderDirty || this.savingOrder || this.data.optimizing) {
      wx.showToast({ title: '请先完成当天调整', icon: 'none' });
      return;
    }
    const index = Number(e.currentTarget.dataset.index);
    if (index === this.data.dayIndex) return;
    const day = this.data.trip.days[index];
    if (!day) return;
    this.setData({ dayIndex: index, currentDay: day, weatherPick: index });
    this.loadDayRouteMeta(index);
    // py：切换日期重新计算下一步打卡
    const next = this.calcNextItem(day.plans || []);
    this.setData({ nextItem: next });
  },

  openAdjustMenu() {
    if (this.savingOrder || this.data.optimizing) return;
    if (this.data.editing || this.data.currentDay.plans.length < 2) return this.toggleEdit();
    wx.showActionSheet({
      itemList: ['手动调整', '一键优化路线'],
      success: ({ tapIndex }) => {
        if (tapIndex === 0) this.toggleEdit();
        if (tapIndex === 1) this.optimizeDay();
      }
    });
  },

  // ---------- 手动排序（完成调整时持久化到后端） ----------
  toggleEdit() {
    if (this.savingOrder || this.data.optimizing) return;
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
    this.savingOrder = true;
    api.trips.saveDayOrder(day.id, plans.map(p => p.id))
      .then(() => {
        invalidateTripCaches(this.tripId);
        wx.showToast({ title: '顺序已保存', icon: 'success' });
        this.loadDayRouteMeta(this.data.dayIndex);
      })
      .catch((err) => {
        this.orderDirty = true;
        this.setData({ editing: true });
        wx.showToast({ title: (err && err.message) || '顺序保存失败，请重试', icon: 'none' });
      }).finally(() => { this.savingOrder = false; });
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

  // ---------- 拖拽排序（编辑态拖动手柄实时交换顺序，松手后点「完成」统一保存） ----------
  onDragStart(e) {
    if (!this.data.editing) return;
    const index = Number(e.currentTarget.dataset.index);
    const touch = (e.touches && e.touches[0]) || null;
    if (!touch || !Number.isInteger(index)) return;
    this.dragState = { index, startY: touch.clientY, rects: null, busy: false };
    this.setData({ dragIndex: index });
    this.measurePlanRects();
  },

  measurePlanRects() {
    const st = this.dragState;
    if (!st) return;
    const q = wx.createSelectorQuery().in(this);
    q.selectAll('.plan').boundingClientRect((rects) => {
      if (this.dragState === st && Array.isArray(rects) && rects.length) {
        st.rects = rects.map(r => ({ top: r.top, bottom: r.bottom, mid: r.top + r.height / 2 }));
      }
    }).exec();
  },

  onDragMove(e) {
    const st = this.dragState;
    if (!st || !this.data.editing) return;
    const touch = (e.touches && e.touches[0]) || null;
    if (!touch || !st.rects || !st.rects.length) return;
    const y = touch.clientY;
    const curIdx = st.index;
    let nextIdx = curIdx;
    for (let i = 0; i < st.rects.length; i += 1) {
      if (i < curIdx && y < st.rects[i].mid) {
        nextIdx = i;
        break;
      }
      if (i > curIdx && y > st.rects[i].mid) {
        nextIdx = i;
      }
    }
    if (nextIdx !== curIdx) {
      const plans = this.data.currentDay.plans.slice();
      const moved = plans.splice(curIdx, 1)[0];
      if (!moved) return;
      plans.splice(nextIdx, 0, moved);
      st.index = nextIdx;
      this.orderDirty = true;
      if (typeof wx.vibrateShort === 'function') {
        wx.vibrateShort({ type: 'light' });
      }
      this.setDayPlans(plans);
      this.setData({ dragIndex: nextIdx }, () => this.measurePlanRects());
    }
  },

  onDragEnd() {
    if (!this.dragState && this.data.dragIndex === -1) return;
    this.dragState = null;
    this.setData({ dragIndex: -1 });
  },

  // 删除当天安排：写库 DELETE /api/items/:id，成功后从本地 plans 移除
  removePlan(e) {
    const index = Number(e.currentTarget.dataset.index);
    const plan = this.data.currentDay.plans[index];
    if (!plan) return;
    wx.showModal({
      title: '删除安排',
      content: '确定删除「' + plan.name + '」吗？删除后无法恢复。',
      confirmColor: THEME.DANGER,
      success: (res) => {
        if (!res.confirm) return;
        if (!plan.id || this.data.offline) {
          wx.showToast({ title: '离线状态下无法删除，请连接后端后重试', icon: 'none' });
          return;
        }
        wx.showLoading({ title: '删除中…', mask: true });
        api.trips.removeItem(plan.id)
          .then(() => {
            this.dayRequest = null;
            invalidateTripCaches(this.tripId);
            const plans = this.data.currentDay.plans.filter(item => item.id !== plan.id);
            this.setDayPlans(plans);
            wx.hideLoading();
            wx.showToast({ title: '已删除', icon: 'success' });
            this.loadDayRouteMeta(this.data.dayIndex);
          })
          .catch(err => {
            wx.hideLoading();
            wx.showToast({ title: (err && err.message) || '删除失败', icon: 'none' });
          });
      }
    });
  },

  // 更新当前天的 plans 并同步更新当日动态路线（同步 currentDay 与 trip.days 两处引用）
  setDayPlans(plans) {
    const cleared = (plans || []).map(p => (p && p.roadMeters ? Object.assign({}, p, { roadMeters: 0 }) : p));
    const nextPlans = model.attachPlanGaps(cleared);
    const days = this.data.trip.days.slice();
    const route = model.deriveDayRoute(nextPlans);
    days[this.data.dayIndex] = Object.assign({}, days[this.data.dayIndex], { plans: nextPlans, route });
    this.setData({
      'trip.days': days,
      currentDay: days[this.data.dayIndex],
      nextItem: this.calcNextItem(nextPlans)
    });
  },

  // ---------- 一键优化当天路线 ----------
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
      invalidateTripCaches(this.tripId);
      const plans = this.data.currentDay.plans || [];
      const byId = {};
      plans.forEach(p => { byId[String(p.id)] = p; });
      const next = (r.items || []).map(it => {
        const local = byId[String(it.id)];
        if (!local) return null;
        return Object.assign({}, local, { time: it.time || '' });
      }).filter(Boolean);

      if (next.length !== plans.length) {
        await this.fetchDays(this.data.trip.id);
      } else {
        this.setDayPlans(next);
        this.loadDayRouteMeta(this.data.dayIndex);
      }
      this.setData({ optimizing: false });

      if (!r.changed) {
        const extra = r.skipped > 0 ? '（' + r.skipped + ' 个无坐标未参与）' : '';
        wx.showToast({ title: '现在的顺序已经很顺了' + extra, icon: 'none' });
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
    const ds = e.currentTarget.dataset;
    const name = ds.name;
    const lat = Number(ds.lat);
    const lng = Number(ds.lng);
    const city = (this.data.trip && this.data.trip.city) || '';
    // 把安排自带坐标一并带过去，地点详情页可立即展示地图，不必等接口反查
    let url = '/subpages/spot-detail/spot-detail?name=' + encodeURIComponent(name);
    if (Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0)) {
      url += '&lat=' + lat + '&lng=' + lng;
    }
    if (city) url += '&city=' + encodeURIComponent(city);
    nav.navigateTo({ url });
  },

  // ---------- 天气弹层 s06 ----------
  openWeather() {
    this.setData({ sheet: 'weather', weatherPick: this.data.dayIndex });
  },

  pickWeather(e) {
    if (this.data.editing || this.orderDirty || this.savingOrder || this.data.optimizing) {
      wx.showToast({ title: '请先完成当天调整', icon: 'none' });
      return;
    }
    const index = Number(e.currentTarget.dataset.index);
    const day = this.data.trip.days[index];
    if (!day) return;
    this.setData({ weatherPick: index, dayIndex: index, currentDay: day });
    this.loadDayRouteMeta(index);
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
    const span = this.staySpanOf(this.data.trip.days);
    const place = address || (city ? city + '市区' : '行程住宿');
    const stay = {
      name,
      address,
      phone: (form.phone || '').trim(),
      note: (form.note || '').trim(),
      lat: this.data.stay.lat || 0,
      lng: this.data.stay.lng || 0,
      meta: place + ' · ' + span.text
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
      confirmColor: THEME.DANGER,
      success: (res) => {
        if (!res.confirm) return;
        this.setData({ saving: true });
        const span = this.staySpanOf(this.data.trip.days);
        model.deleteStay(this.tripId, this.data.trip.city || '', span.nights).then((result) => {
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
      .catch(() => { });
  },

  openAdd() {
    const day = this.data.currentDay;
    const dayId = day && day.id;
    if (!dayId || this.data.offline) {
      wx.showToast({ title: '请先连接后端或创建行程日后再添加', icon: 'none' });
      return;
    }
    this.loadFavPicks();
    this.setData({
      sheet: 'add',
      editingItemId: '',
      uploadingImages: false,
      addForm: { time: '', name: '', category: model.ADD_CATEGORIES[0], note: '', duration: '60', images: [] }
    });
  },

  openEditItem(e) {
    const index = Number(e.currentTarget.dataset.index);
    const plan = this.data.currentDay.plans[index];
    if (!plan) return;
    if (!plan.id || this.data.offline) {
      wx.showToast({ title: '离线状态下不可编辑，连接后端后可操作', icon: 'none' });
      return;
    }
    const cat = model.ADD_CATEGORIES.indexOf(plan.category) >= 0 ? plan.category : model.ADD_CATEGORIES[0];
    this.editingOriginName = plan.name || '';
    const images = (plan.rawImages || []).map(raw => ({
      raw,
      url: typeof api.resolveUrl === 'function' ? api.resolveUrl(raw) : raw
    }));
    this.setData({
      sheet: 'add',
      editingItemId: String(plan.id),
      uploadingImages: false,
      addForm: {
        time: plan.time || '',
        name: plan.name || '',
        category: cat,
        note: plan.rawNote || '',
        duration: (plan.duration || '').replace(/分钟$/, ''),
        lat: plan.lat || 0,
        lng: plan.lng || 0,
        images
      }
    });
  },

  async pickNoteImages() {
    if (this.data.uploadingImages || this.data.offline) return;
    const current = (this.data.addForm && this.data.addForm.images) || [];
    const remain = 4 - current.length;
    if (remain <= 0) {
      wx.showToast({ title: '最多添加 4 张图片备注', icon: 'none' });
      return;
    }
    try {
      const res = await new Promise((resolve, reject) => {
        wx.chooseMedia({
          count: remain,
          mediaType: ['image'],
          sourceType: ['album', 'camera'],
          sizeType: ['compressed'],
          success: resolve,
          fail: reject
        });
      });
      const files = (res && res.tempFiles) || [];
      if (!files.length) return;
      this.setData({ uploadingImages: true });
      const next = current.slice();
      for (let i = 0; i < files.length; i += 1) {
        const tempPath = files[i].tempFilePath;
        if (!tempPath) continue;
        const dataUrl = await imageToDataUrl(tempPath);
        const uploaded = await api.uploads.image(dataUrl);
        if (uploaded && uploaded.url) {
          next.push({ raw: uploaded.url, url: api.resolveUrl(uploaded.url) });
        }
      }
      this.setData({ 'addForm.images': next.slice(0, 4), uploadingImages: false });
    } catch (err) {
      this.setData({ uploadingImages: false });
      const msg = String((err && (err.message || err.errMsg)) || '');
      if (msg.indexOf('cancel') >= 0) return;
      wx.showToast({ title: msg || '图片上传失败', icon: 'none' });
    }
  },

  removeNoteImage(e) {
    const idx = Number(e.currentTarget.dataset.index);
    const list = ((this.data.addForm && this.data.addForm.images) || []).slice();
    list.splice(idx, 1);
    this.setData({ 'addForm.images': list });
  },

  previewFormImages(e) {
    const idx = Number(e.currentTarget.dataset.index) || 0;
    const urls = ((this.data.addForm && this.data.addForm.images) || []).map(x => x.url).filter(Boolean);
    if (urls.length) wx.previewImage({ urls, current: urls[idx] || urls[0] });
  },

  previewPlanImages(e) {
    const pIdx = Number(e.currentTarget.dataset.pindex);
    const iIdx = Number(e.currentTarget.dataset.iindex) || 0;
    const plan = this.data.currentDay.plans[pIdx];
    const urls = (plan && plan.images) || [];
    if (urls.length) wx.previewImage({ urls, current: urls[iIdx] || urls[0] });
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
    if (!day || !day.id || this.data.offline) {
      wx.showToast({ title: '离线状态下无法保存', icon: 'none' });
      return;
    }
    const formForSubmit = Object.assign({}, this.data.addForm);
    // 编辑模式下若改了地点名称，清空旧坐标让服务端按新地点重算经纬度
    if (this.data.editingItemId && this.editingOriginName && formForSubmit.name.trim() !== this.editingOriginName) {
      formForSubmit.lat = 0;
      formForSubmit.lng = 0;
    }
    const built = model.buildItemPayload(formForSubmit);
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
        invalidateTripCaches(this.tripId);
        this.editingOriginName = '';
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
  changePanel(e) {
    if (this.data.editing || this.savingOrder || this.data.optimizing) {
      wx.showToast({ title: '请先完成当天排序', icon: 'none' });
      return;
    }
    const panel = e.currentTarget.dataset.panel;
    if (panel === 'discover') {
      const query = 'tripId=' + encodeURIComponent(this.tripId) +
        '&dayId=' + encodeURIComponent(this.data.currentDay.id || '') +
        '&city=' + encodeURIComponent(this.data.trip.city || '');
      return nav.navigateTo({ url: '/subpages/trip-places/trip-places?' + query });
    }
    if (panel === 'map') return this.openRoute({ scope: 'all' });
    if (panel === 'budget') return this.goBudget();
    this.setData({ detailPanel: panel });
  },

  openDiscover() {
    this.changePanel({ currentTarget: { dataset: { panel: 'discover' } } });
  },

  openAiPlan() {
    const id = this.tripId || '';
    nav.navigateTo({
      url: '/subpages/ai-plan/ai-plan' + (id ? '?tripId=' + id : '')
    });
  },

  openRoute(opts) {
    const trip = this.data.trip;
    if (!trip) return;
    const day = this.data.currentDay || {};
    const route = day.route || {};
    const plans = day.plans || [];
    const last = plans[plans.length - 1];
    const lat = route.lat || (last && last.lat) || 0;
    const lng = route.lng || (last && last.lng) || 0;
    const scope = (opts && opts.scope) || 'all';

    const query = [
      'tripId=' + encodeURIComponent(this.tripId || ''),
      'dayId=' + encodeURIComponent(day.id || ''),
      'scope=' + encodeURIComponent(scope),
      'from=' + encodeURIComponent(route.from || ''),
      'to=' + encodeURIComponent(route.to || ''),
      'city=' + encodeURIComponent(trip.city || ''),
      'duration=' + encodeURIComponent(route.duration || ''),
      'distance=' + encodeURIComponent(route.distance || ''),
      'lat=' + lat,
      'lng=' + lng
    ].join('&');

    nav.navigateTo({ url: '/subpages/route/route?' + query });
  },

  goBudget() {
    const q = this.tripId && !this.data.offline ? '?tripId=' + encodeURIComponent(this.tripId) : '';
    nav.navigateTo({ url: '/subpages/budget/budget' + q });
  },

  goAssistant() {
    this.setData({ sheet: '' });
    const q = this.tripId && !this.data.offline ? '?tripId=' + encodeURIComponent(this.tripId) : '';
    nav.navigateTo({ url: '/subpages/assistant/assistant' + q });
  },

  goChecklist() {
    const q = this.tripId ? '?tripId=' + encodeURIComponent(this.tripId) : '';
    nav.navigateTo({ url: '/subpages/checklist/checklist' + q });
  },

  goNotes() {
    const q = this.tripId ? '?tripId=' + encodeURIComponent(this.tripId) : '';
    nav.navigateTo({ url: '/subpages/notes/notes' + q });
  },

  editTrip() {
    if (!this.tripId || this.data.offline) {
      wx.showToast({ title: '离线状态暂不可编辑行程', icon: 'none' });
      return;
    }
    nav.navigateTo({ url: '/subpages/trip-edit/trip-edit?tripId=' + encodeURIComponent(this.tripId) });
  },

  // ---------- 只读分享 ----------
  updateShare(code) {
    this.dayRequest = null;
    this._lastTripSig = '';
    invalidateTripCaches(this.tripId);
    this.setData({ shareCode: code, 'trip.shareCode': code });
    if (code) wx.showShareMenu({ menus: ['shareAppMessage'] });
    else wx.hideShareMenu({ menus: ['shareAppMessage'] });
  },

  async openShare() {
    if (this.sharingLoading || this.revokingShare) return;
    const trip = this.data.trip;
    if (!trip || !trip.id) {
      wx.showToast({ title: '行程还在加载中', icon: 'none' });
      return;
    }

    this.sharingLoading = true;
    try {
      const r = await api.trips.share(trip.id);
      this.updateShare(r.share_code);
      wx.showModal({
        title: r.reused ? '分享链接已就绪' : '分享已开启',
        content: '分享码 ' + r.share_code.toUpperCase() + '。点右上角「···」转发，或复制分享码发给朋友。',
        cancelText: '完成',
        confirmText: '复制代码',
        success: res => { if (res.confirm) wx.setClipboardData({ data: r.share_code }); }
      });
    } catch (err) {
      wx.showToast({ title: err.message || '分享开启失败', icon: 'none' });
    } finally {
      this.sharingLoading = false;
    }
  },

  revokeShare() {
    if (this.revokingShare || this.sharingLoading) return;
    const trip = this.data.trip;
    if (!trip || !trip.id) return;
    wx.showModal({
      title: '关闭分享',
      content: '关闭后，已经发出去的链接和海报二维码会立即失效，对方将无法再查看。确定关闭？',
      confirmColor: THEME.DANGER,
      success: (res) => {
        if (!res.confirm) return;
        this.revokingShare = true;
        api.trips.revokeShare(trip.id)
          .then(() => {
            this.updateShare('');
            wx.showToast({ title: '分享已关闭', icon: 'success' });
          })
          .catch(err => wx.showToast({ title: (err && err.message) || '关闭失败', icon: 'none' }))
          .then(() => { this.revokingShare = false; });
      }
    });
  },

  async openPoster(mode) {
    if (this.sharingLoading || this.revokingShare) return;
    const trip = this.data.trip;
    if (!trip || !trip.id) {
      wx.showToast({ title: '行程还在加载中', icon: 'none' });
      return;
    }
    const targetMode = mode === 'long' ? 'long' : 'poster';

    let code = this.data.shareCode;
    if (!code) {
      const confirm = await new Promise(resolve => wx.showModal({
        title: targetMode === 'long' ? '开启只读分享并导出长图？' : '开启只读分享并生成海报？',
        content: '持有分享码的人可以查看昵称、日程和地点备注。你随时可以关闭分享。',
        confirmText: '开启分享',
        success: result => resolve(result.confirm),
        fail: () => resolve(false)
      }));
      if (!confirm || this.sharingLoading || this.revokingShare) return;
      this.sharingLoading = true;
      wx.showLoading({ title: targetMode === 'long' ? '准备长图…' : '准备海报…', mask: true });
      try {
        const r = await api.trips.share(trip.id);
        code = r.share_code;
        this.updateShare(code);
      } catch (err) {
        wx.showToast({ title: err.message || '分享开启失败', icon: 'none' });
        return;
      } finally {
        this.sharingLoading = false;
        wx.hideLoading();
      }
    }

    nav.navigateTo({
      url: '/subpages/share-poster/share-poster?code=' + code + (targetMode === 'long' ? '&mode=long' : '')
    });
  },

  openLongImage() {
    this.openPoster('long');
  },

  async togglePublish() {
    if (this.data.publishing) return;
    const trip = this.data.trip;
    if (!trip || !trip.id || this.data.offline) {
      wx.showToast({ title: '离线状态下不可操作', icon: 'none' });
      return;
    }
    const nextPublic = !this.data.isPublic;
    wx.showModal({
      title: nextPublic ? '发布到攻略广场' : '取消发布攻略',
      content: nextPublic
        ? '发布后其他用户可在「发现 → 攻略」浏览此行程日程（不含预算、账目和备忘），并点赞或一键复制。确定发布？'
        : '取消发布后将从攻略广场下架，你的私人行程不受影响。',
      confirmText: nextPublic ? '立即发布' : '下架',
      confirmColor: nextPublic ? THEME.BRAND : THEME.DANGER,
      success: async (res) => {
        if (!res.confirm) return;
        this.setData({ publishing: true });
        try {
          const updated = await api.trips.publish(trip.id, { public: nextPublic });
          invalidateTripCaches(trip.id);
          this.setData({ isPublic: !!(updated && updated.is_public), 'trip.isPublic': !!(updated && updated.is_public), publishing: false });
          wx.showToast({ title: nextPublic ? '已发布到攻略广场' : '已取消发布', icon: 'success' });
        } catch (err) {
          this.setData({ publishing: false });
          wx.showToast({ title: (err && err.message) || '操作失败', icon: 'none' });
        }
      }
    });
  },

  // 删除行程：软删除移入回收站，可在「我的 → 回收站」恢复或彻底删除
  deleteTrip() {
    if (this.deletingTrip) return;
    const trip = this.data.trip;
    if (!trip || !trip.id || this.data.offline) {
      wx.showToast({ title: '离线状态下不可删除', icon: 'none' });
      return;
    }
    wx.showModal({
      title: '移入回收站',
      content: '「' + (trip.name || '这个行程') + '」将被移入回收站，可在「我的 → 回收站」中一键恢复或彻底删除。确定移除？',
      confirmText: '确认移除',
      cancelText: '取消',
      confirmColor: THEME.DANGER,
      success: (res) => {
        if (!res.confirm) return;
        this.deletingTrip = true;
        wx.showLoading({ title: '移除中…', mask: true });
        api.trips.remove(trip.id)
          .then(() => {
            invalidateTripCaches(trip.id);
            const app = getApp();
            if (app && app.globalData) app.globalData.currentTripId = null;
            wx.hideLoading();
            wx.showToast({ title: '已移入回收站', icon: 'success' });
            setTimeout(() => {
              wx.switchTab({
                url: '/pages/trips/trips',
                fail: () => { this.deletingTrip = false; }
              });
            }, 600);
          })
          .catch(err => {
            this.deletingTrip = false;
            wx.hideLoading();
            wx.showToast({ title: (err && err.message) || '删除失败', icon: 'none' });
          });
      },
      fail: () => {
        wx.showToast({ title: '弹窗打开失败，请重试', icon: 'none' });
      }
    });
  },

  onShareAppMessage() {
    const trip = this.data.trip || {};
    const code = this.data.shareCode;
    return {
      title: trip.name ? trip.name + ' · 旅行计划' : '我的旅行计划',
      path: code ? '/subpages/share/share?code=' + code : '/pages/index/index'
    };
  },

  // ========= py新增函数 开始 =========
  /** 计算下一步待打卡站点 */
  calcNextItem(list) {
    if (!Array.isArray(list)) return null
    // 找第一个未打卡的
    return list.find(item => !item.checked_in_at) || null
  },

  // 打开打卡弹窗（单个景点打卡）
  handleOpenCheckin(e) {
    const itemId = e.currentTarget.dataset.itemId
    this.setData({
      showCheckinSheet: true,
      sheetMode: "checkin",
      currentOperateItemId: itemId
    })
  },

  // 打开今日结营分享弹窗
  handleOpenDaySummary() {
    this.setData({
      showCheckinSheet: true,
      sheetMode: "day-summary",
      currentOperateItemId: null
    })
  },

  // 关闭弹窗
  handleCloseSheet() {
    this.setData({
      showCheckinSheet: false,
      currentOperateItemId: null
    })
  },

  // 打卡提交成功回调，重新刷新页面数据
  onCheckinSuccess() {
    this.handleCloseSheet()
    // 重新拉取行程数据，刷新打卡状态、重新计算下一步
    this.fetchDays(this.tripId)
  }
  // ========= py新增函数 结束 =========
});
