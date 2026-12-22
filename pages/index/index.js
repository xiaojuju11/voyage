// 首页 —— Owner: yzh
// 数据来源：GET /api/trips + /days + /checklist + /amap/weather（接口优先）；
// 后端未连接时只读本机已缓存的真实行程数据，绝不展示写死假行程或假提醒。
const api = require('../../utils/api.js');
const nav = require('../../utils/nav.js');
const { parseISO, midnight, daysBetween, dateText } = require('../../utils/date.js');
const { pickActiveTrip, TRIPS_CACHE_KEY } = require('../../utils/trip.js');
const { syncTabBar } = require('../../utils/tabbar.js');
const CACHE_KEY = 'voyage.home.cache';

const { coverForCity } = require('../../utils/covers');

const places = require('../favorites/model');
const { normalizeTrips } = require('../trips/model');

const ENTRIES = [
  { title: '智能规划', path: '/subpages/ai-plan/ai-plan', icon: 'dt-plan', tone: 'spot' },
  { title: '智能解析', path: '/subpages/ai-plan/ai-plan?mode=parse', icon: 'dt-parse', tone: 'note' },
  { title: '出行清单', path: '/subpages/checklist/checklist', icon: 'dt-backpack', tone: 'transit' },
  { title: '预算统计', path: '/subpages/budget/budget', icon: 'dt-wallet', tone: 'food' }
];

function computeOverviewStats(rows) {
  const list = Array.isArray(rows) ? rows : [];
  if (!list.length) return { trips: 0, cities: 0, days: 0 };
  const cities = new Set();
  let days = 0;
  for (const r of list) {
    const city = String((r && (r.city || r.dest)) || '').trim();
    if (city) cities.add(city);
    const d = datesOf(r);
    if (d) days += Math.max(1, daysBetween(d.start, d.end) + 1);
  }
  return { trips: list.length, cities: cities.size, days };
}

// 首页标题与微信右上角胶囊对齐，给不同机型的状态栏留出空间。
function headerMetrics() {
  const info = wx.getWindowInfo ? wx.getWindowInfo() : {};
  const status = info.statusBarHeight || 20;
  const capsule = wx.getMenuButtonBoundingClientRect && wx.getMenuButtonBoundingClientRect();
  if (capsule && capsule.height > 0 && capsule.top >= status) {
    return { headerTop: capsule.top, headerHeight: capsule.height };
  }
  return { headerTop: status + 4, headerHeight: 36 };
}

function tripCards(rows) {
  return normalizeTrips(rows.slice(0, 2)).map(t => ({
    id: t.id, name: t.name, cover: t.cover, duration: t.duration,
    date: t.dateText.replace(/ /g, ''),
    status: { ongoing: '进行中', upcoming: '待出发', past: '已结束' }[t.status]
  }));
}

function cachedTrips() {
  try {
    const rows = wx.getStorageSync(TRIPS_CACHE_KEY);
    return Array.isArray(rows) ? rows : [];
  } catch (_) { return []; }
}

// 兼容 start_date / end_date 与 startDate / endDate
function datesOf(raw) {
  if (!raw) return null;
  const s = parseISO(raw.start_date || raw.startDate);
  if (!s) return null;
  const e = parseISO(raw.end_date || raw.endDate) || s;
  return { start: midnight(s), end: midnight(e) };
}

function readHomeCache() {
  try {
    const cached = wx.getStorageSync(CACHE_KEY);
    return cached && typeof cached === 'object' ? cached : null;
  } catch (e) {
    return null;
  }
}

function writeStorageAsync(key, data) {
  try {
    if (typeof wx.setStorage === 'function') wx.setStorage({ key, data });
    else wx.setStorageSync(key, data);
  } catch (e) {}
}

function writeHomeCache(data) {
  writeStorageAsync(CACHE_KEY, data);
}

function buildModel(raw) {
  const d = datesOf(raw);
  if (!d) return null;

  const start = d.start;
  const end = d.end;
  const days = Math.max(1, daysBetween(start, end) + 1);
  const firstDate = (start.getMonth() + 1) + '月' + start.getDate() + '日';
  const range = days === 1 ? firstDate : firstDate + '–' + (end.getMonth() + 1) + '月' + end.getDate() + '日';
  const today = midnight(new Date());

  let badge = '';
  let activeDayIndex = 1;
  if (today < start) {
    badge = '距出发还有 ' + daysBetween(today, start) + ' 天';
  } else if (today > end) {
    badge = '已结束';
  } else {
    activeDayIndex = daysBetween(start, today) + 1;
    badge = '第' + activeDayIndex + '天';
  }

  return {
    id: raw.id,
    city: raw.city || raw.dest || '',
    cover: raw.cover || coverForCity(raw.city || raw.dest),
    name: raw.title || raw.name || ((raw.city || raw.dest) ? (raw.city || raw.dest) + '之旅' : '未命名行程'),
    range,
    days,
    badge,
    activeDayIndex,
    start,
    today
  };
}

function buildDynamicDetails(trip, days, weatherRes, checklist) {
  const dayList = Array.isArray(days) ? days : [];
  const targetDay = dayList.find(d => Number(d.day_index) === trip.activeDayIndex) || null;
  const items = (targetDay && Array.isArray(targetDay.items)) ? targetDay.items : [];
  const names = items.map(it => it && it.name).filter(Boolean);

  const routeLabel = targetDay
    ? (trip.badge.indexOf('第') === 0 ? '今日路线（D' + targetDay.day_index + '）' : '第 ' + targetDay.day_index + ' 天路线')
    : '日程安排';
  const routeText = names.join(' → ');

  let tip = '';
  const casts = (weatherRes && weatherRes.casts) || [];
  const matchedCast = targetDay && casts.find(c => c.date === targetDay.date);
  if (matchedCast && matchedCast.dayWeather && trip.city) {
    const temps = [matchedCast.nightTemp, matchedCast.dayTemp];
    const range = temps.every(t => t != null && t !== '') ? ' · ' + temps.join('~') + '℃' : '';
    tip = trip.city + ' ' + dateText(matchedCast.date) + ' ' + matchedCast.dayWeather + range;
  } else if (Array.isArray(checklist)) {
    const todoCount = checklist.filter(it => !(it.done === true || it.done === 1 || it.done === '1')).length;
    if (todoCount) tip = '出行清单还有 ' + todoCount + ' 项待准备';
  }

  return {
    routeLabel,
    routeText,
    tip,
    targetDayId: targetDay && targetDay.id ? String(targetDay.id) : '',
    fromName: names[0] || '',
    toName: names[names.length - 1] || '',
    hasRoute: names.length >= 2
  };
}

Page({
  data: {
    entries: ENTRIES,
    destination: '',
    headerTop: 24,
    headerHeight: 36,
    cities: ['杭州', '成都', '厦门'],
    recentTrips: [],
    stats: { trips: 0, cities: 0, days: 0 },
    favoritesOffline: true,
    savingFavorite: false,
    featured: [],
    trip: null,
    hasTrip: false,
    routeLabel: '日程安排',
    routeText: '',
    offline: false,
    errorMsg: '',
    loading: true,
    tip: '正在同步行程动态…',
    // ===== py新增data =====
    homeNextCheckin: null
  },

  onLoad() {
    this.setData(headerMetrics());
    this.weatherCooldownUntil = 0;
    const cached = readHomeCache();
    const cachedTrip = cached && cached.rawTrip ? buildModel(cached.rawTrip) : null;
    if (cachedTrip) {
      if (cached.routeInfo) this.routeInfo = cached.routeInfo;
      this.setData({
        trip: {
          id: cachedTrip.id,
          name: cachedTrip.name,
          range: cachedTrip.range,
          days: cachedTrip.days,
          badge: cachedTrip.badge,
          cover: cachedTrip.cover
        },
        recentTrips: tripCards(cachedTrips()),
        stats: computeOverviewStats(cachedTrips()),
        hasTrip: true,
        routeLabel: cached.routeLabel || '日程安排',
        routeText: cached.routeText || '',
        tip: cached.tip || '正在同步行程动态…',
        loading: false
      });
    }
  },

  onShow() {
    syncTabBar(this, 0, false);
    this.fetchTrip();
  },

  onHide() {
    this.activeRequest = null;
    this.activeWeatherReq = null;
  },

  onResize() { this.setData(headerMetrics()); },

  onUnload() {
    this.activeRequest = null;
    this.activeWeatherReq = null;
  },

  fetchTrip() {
    const request = {};
    this.activeRequest = request;
    this.activeWeatherReq = null;
    if (!this.data.hasTrip) {
      this.setData({ loading: true });
    }

    this.loadFeatured(request);
    api.trips.list()
      .then(async (list) => {
        if (this.activeRequest !== request) return;
        const rows = Array.isArray(list) ? list : [];
        const picked = pickActiveTrip(rows, getApp().globalData.currentTripId);
        const trip = buildModel(picked);
        if (!trip) {
          const app = getApp();
          if (app && app.globalData) app.globalData.currentTripId = null;
          this.routeInfo = null;
          this.activeWeatherReq = null;
          this.setData({
            trip: null,
            recentTrips: [],
            stats: { trips: 0, cities: 0, days: 0 },
            hasTrip: false,
            routeLabel: '日程安排',
            routeText: '',
            offline: false,
            errorMsg: '',
            loading: false,
            homeNextCheckin: null,
            tip: '还没有行程，点击上方新建旅程或让 AI 帮你规划路线。'
          });
          writeStorageAsync(TRIPS_CACHE_KEY, rows);
          writeHomeCache(null);
          return;
        }

        const app = getApp();
        if (app && app.globalData && trip.id !== undefined) app.globalData.currentTripId = trip.id;

        const [days, checklist] = trip.badge === '已结束' ? [[], []] : await Promise.all([
          api.trips.days(trip.id).catch(() => []),
          api.checklist.list(trip.id).catch(() => [])
        ]);

        if (this.activeRequest !== request) return;
        const details = buildDynamicDetails(trip, days, null, checklist);
        let homeNextCheckin = null;
        if (trip.badge !== '已结束' && Array.isArray(days)) {
          for (const d of days) {
            const found = (d.items || []).find(it => it && it.name && !it.checked_in_at);
            if (found) {
              homeNextCheckin = { id: found.id, name: found.name, tripId: trip.id };
              break;
            }
          }
        }
        const routeInfo = {
          tripId: trip.id,
          city: trip.city || '',
          dayId: details.targetDayId,
          from: details.fromName,
          to: details.toName,
          hasRoute: details.hasRoute
        };
        this.routeInfo = routeInfo;
        const viewTrip = {
          id: trip.id,
          name: trip.name,
          range: trip.range,
          days: trip.days,
          badge: trip.badge,
          cover: trip.cover
        };

        const recentTrips = tripCards(rows);
        const stats = computeOverviewStats(rows);
        const cur = this.data;
        const sameTrip = cur.trip &&
          String(cur.trip.id) === String(viewTrip.id) &&
          cur.trip.name === viewTrip.name &&
          cur.trip.range === viewTrip.range &&
          cur.trip.days === viewTrip.days &&
          cur.trip.badge === viewTrip.badge &&
          cur.trip.cover === viewTrip.cover;
        const sameView = sameTrip &&
          JSON.stringify(cur.recentTrips) === JSON.stringify(recentTrips) &&
          cur.stats.trips === stats.trips &&
          cur.stats.cities === stats.cities &&
          cur.stats.days === stats.days &&
          cur.hasTrip === true &&
          cur.routeLabel === details.routeLabel &&
          cur.routeText === details.routeText &&
          cur.tip === details.tip &&
          cur.offline === false &&
          cur.errorMsg === '' &&
          cur.loading === false &&
          JSON.stringify(cur.homeNextCheckin) === JSON.stringify(homeNextCheckin);

        if (!sameView) {
          this.setData({
            trip: viewTrip,
            recentTrips,
            stats,
            hasTrip: true,
            routeLabel: details.routeLabel,
            routeText: details.routeText,
            tip: details.tip,
            homeNextCheckin,
            offline: false,
            errorMsg: '',
            loading: false
          });
          writeStorageAsync(TRIPS_CACHE_KEY, rows);
          writeHomeCache({
            rawTrip: picked,
            routeLabel: details.routeLabel,
            routeText: details.routeText,
            tip: details.tip,
            routeInfo
          });
        }

        // 天气作为异步增强项后台拉取，不阻塞首页首屏与切 Tab 流畅度
        if (trip.badge !== '已结束' && trip.city && days.length && Date.now() >= (this.weatherCooldownUntil || 0)) {
          const reqToken = {};
          this.activeWeatherReq = reqToken;
          api.amap.weather(trip.city)
            .then((weatherRes) => {
              if (this.activeWeatherReq !== reqToken || !weatherRes) return;
              const nextDetails = buildDynamicDetails(trip, days, weatherRes, checklist);
              if (nextDetails.tip && nextDetails.tip !== this.data.tip) {
                this.setData({ tip: nextDetails.tip });
                writeHomeCache({
                  rawTrip: picked,
                  routeLabel: nextDetails.routeLabel,
                  routeText: nextDetails.routeText,
                  tip: nextDetails.tip,
                  routeInfo
                });
              }
            })
            .catch(() => {
              this.weatherCooldownUntil = Date.now() + 60000;
            });
        }
      })
      .catch((err) => {
        if (this.activeRequest !== request) return;
        const cached = readHomeCache();
        const cachedTrip = cached && cached.rawTrip ? buildModel(cached.rawTrip) : null;
        this.setData({
          trip: cachedTrip ? {
            id: cachedTrip.id,
            name: cachedTrip.name,
            range: cachedTrip.range,
            days: cachedTrip.days,
            badge: cachedTrip.badge,
            cover: cachedTrip.cover
          } : null,
          hasTrip: !!cachedTrip,
          recentTrips: tripCards(cachedTrips()),
          routeLabel: (cached && cached.routeLabel) || '日程安排',
          routeText: (cached && cached.routeText) || '',
          tip: (cached && cached.tip) || '暂未连接到后端服务，连接后即可同步行程与天气提醒。',
          offline: true,
          errorMsg: (err && err.message) || '接口未连接',
          loading: false
        });
      });
  },

  retry() {
    if (typeof api.clearCache === 'function') api.clearCache(true);
    this.weatherCooldownUntil = 0;
    this.fetchTrip();
  },

  openCover() {
    if (this.data.hasTrip) this.goDetail();
    else if (!this.data.loading) this.goCreate();
  },

  async loadFeatured(request) {
    try {
      const { spots } = await places.listSpots();
      if (this.activeRequest !== request) return;
      const featured = spots.filter(s => s.id && s.image).slice(0, 2);
      this.setData({ featured, favoritesOffline: true });
      if (!featured.length) return;
      const saved = await places.getFavorites().catch(() => ({ spots: [], offline: true }));
      if (this.activeRequest !== request) return;
      this.setData({
        favoritesOffline: saved.offline,
        featured: featured.map(spot => {
          const match = saved.spots.find(f => f.id === spot.id ||
            (f.name === spot.name && f.city === spot.city));
          return { ...spot, favoriteId: match ? match.favoriteId : '' };
        })
      });
    } catch {
      if (this.activeRequest === request) this.setData({ featured: [] });
    }
  },

  async toggleFavorite(e) {
    const { featured, savingFavorite, favoritesOffline } = this.data;
    const place = featured[e.currentTarget.dataset.index];
    if (!place || savingFavorite || favoritesOffline) return;
    this.setData({ savingFavorite: true });
    try {
      const favoriteId = await places.setFavorite(place, !place.favoriteId, place.favoriteId);
      if (this.activeRequest) {
        const current = this.data.featured.map(s => s.id === place.id ? { ...s, favoriteId } : s);
        this.setData({ featured: current });
        wx.showToast({ title: favoriteId ? '已收藏' : '已取消收藏', icon: 'none' });
      }
    } catch (err) {
      wx.showToast({ title: err.message || '保存失败，请重试', icon: 'none' });
    } finally {
      if (this.activeRequest) this.setData({ savingFavorite: false });
    }
  },

  openFeatured(e) {
    const place = this.data.featured[e.currentTarget.dataset.index];
    if (!place) return;
    places.rememberSpot(place);
    nav.navigateTo({ url: '/subpages/spot-detail/spot-detail?source=' +
      encodeURIComponent(place.source || 'spots') + '&id=' + encodeURIComponent(place.id) });
  },

  typeDestination(e) { this.setData({ destination: e.detail.value }); },

  explore(e) {
    const city = e && e.currentTarget && e.currentTarget.dataset.city;
    const query = city || this.data.destination.trim();
    getApp().globalData.discoveryEntry = { panel: 'discover', query };
    this.setData({ destination: '' });
    nav.switchTab({ url: '/pages/favorites/favorites' });
  },

  goCreate() {
    nav.navigateTo({ url: '/subpages/trip-edit/trip-edit' });
  },

  goCalendar() {
    nav.navigateTo({ url: '/subpages/calendar/calendar' });
  },

  goPage(e) {
    const path = e.currentTarget.dataset.path;
    if (!path) return;
    // 只允许跳到本页配置过的工具页，避免 data-path 被外部数据污染时跳到任意页面
    if (!ENTRIES.some(entry => entry.path === path)) return;
    const tid = this.data.trip && this.data.trip.id;
    const needsTrip = path === '/subpages/checklist/checklist' || path === '/subpages/budget/budget';
    const url = needsTrip && tid ? (path + '?tripId=' + encodeURIComponent(tid)) : path;
    nav.navigateTo({ url });
  },

  goRoute() {
    const info = this.routeInfo;
    if (info && info.hasRoute && info.tripId && info.dayId) {
      const q = [
        'tripId=' + encodeURIComponent(info.tripId),
        'dayId=' + encodeURIComponent(info.dayId),
        'from=' + encodeURIComponent(info.from || ''),
        'to=' + encodeURIComponent(info.to || ''),
        'city=' + encodeURIComponent(info.city || '')
      ].join('&');
      nav.navigateTo({ url: '/subpages/route/route?' + q });
      return;
    }
    if (!this.data.routeText && this.data.tip && this.data.tip.startsWith('出行清单')) {
      return nav.navigateTo({ url: '/subpages/checklist/checklist?tripId=' + encodeURIComponent(this.data.trip.id) });
    }
    this.goDetail();
  },

  goTrips() {
    nav.switchTab({ url: '/pages/trips/trips' });
  },

  goDetail(e) {
    const index = e && e.currentTarget.dataset.index;
    const trip = index == null ? this.data.trip : this.data.recentTrips[index];
    if (trip && trip.id !== undefined && trip.id !== null) {
      const app = getApp();
      if (app && app.globalData) app.globalData.currentTripId = trip.id;
      nav.navigateTo({ url: '/subpages/trip-detail/trip-detail?tripId=' + encodeURIComponent(trip.id) });
      return;
    }
    this.goTrips();
  }
});
