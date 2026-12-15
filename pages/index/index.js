// 首页 —— Owner: yzh
// 数据来源：GET /api/trips + /days + /checklist + /amap/weather（接口优先）；
// 后端未连接时只读本机已缓存的真实行程数据，绝不展示写死假行程或假提醒。
const api = require('../../utils/api.js');
const nav = require('../../utils/nav.js');
const { isoOf, parseISO, midnight, daysBetween, dateText } = require('../../utils/date.js');
const { pickActiveTrip } = require('../../utils/trip.js');
const CACHE_KEY = 'voyage.home.cache';

const { coverForCity } = require('../../utils/covers');

const places = require('../favorites/model');

const ENTRIES = [
  { title: 'AI 攻略', path: '/subpages/ai-plan/ai-plan', icon: 'ai' },
  { title: '旅行日历', path: '/subpages/calendar/calendar', icon: 'cal' },
  { title: '出行清单', path: '/subpages/checklist/checklist', icon: 'list' },
  { title: '备忘录', path: '/subpages/notes/notes', icon: 'note' }
];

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
  const range = (start.getMonth() + 1) + '月' + start.getDate() + '日–' +
    (end.getMonth() + 1) + '月' + end.getDate() + '日';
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

// 优先使用统一规则选定当前行程
function pickTrip(list) {
  return pickActiveTrip(list);
}

function buildDynamicDetails(trip, days, weatherRes, checklist) {
  const dayList = Array.isArray(days) ? days : [];
  const targetDay = dayList.find(d => Number(d.day_index) === trip.activeDayIndex) || dayList[0] || null;
  const items = (targetDay && Array.isArray(targetDay.items)) ? targetDay.items : [];
  const names = items.map(it => it && it.name).filter(Boolean);

  const routeLabel = targetDay
    ? (trip.badge.indexOf('第') === 0 ? '今日路线（D' + targetDay.day_index + '）' : '第 ' + targetDay.day_index + ' 天路线')
    : '日程安排';
  const routeText = names.length
    ? names.join(' → ')
    : '暂无地点安排 · 点击开始规划';

  let tip = '';
  const casts = (weatherRes && weatherRes.casts) || [];
  const matchedCast = (targetDay && targetDay.date && casts.find(c => c.date === targetDay.date)) || casts[0];
  if (matchedCast && trip.city) {
    const rainHint = /雨|雪|雷/.test(matchedCast.dayWeather || '') ? '，记得随身带伞' : '，祝旅途愉快';
    tip = trip.city + ' ' + (dateText(matchedCast.date) || '近期') + ' ' +
      matchedCast.dayWeather + '（' + matchedCast.nightTemp + '~' + matchedCast.dayTemp + '℃）' + rainHint + '。';
  } else if (Array.isArray(checklist) && checklist.length) {
    const todoCount = checklist.filter(it => !(it.done === true || it.done === 1 || it.done === '1')).length;
    tip = todoCount > 0
      ? '「' + trip.name + '」的出行清单还有 ' + todoCount + ' 项待准备，出发前别忘了核对。'
      : '「' + trip.name + '」的出行清单 ' + checklist.length + ' 项已全部备齐。';
  } else if (items.length) {
    const first = items[0];
    tip = '第 ' + (targetDay ? targetDay.day_index : 1) + ' 天首站：' +
      (first.time ? first.time + ' ' : '') + first.name + '，当天共 ' + items.length + ' 个安排。';
  } else if (trip.today < trip.start) {
    tip = '距离「' + trip.name + '」出发还有 ' + daysBetween(trip.today, trip.start) + ' 天，可提前规划每天路线。';
  } else {
    tip = '点击上方行程卡片即可查看或编辑「' + trip.name + '」的详细日程。';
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
    todayLabel: '',
    featured: [],
    trip: null,
    hasTrip: false,
    routeLabel: '日程安排',
    routeText: '',
    offline: false,
    errorMsg: '',
    loading: true,
    tip: '正在同步行程动态…'
  },

  onLoad() {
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
        hasTrip: true,
        routeLabel: cached.routeLabel || '日程安排',
        routeText: cached.routeText || '',
        tip: cached.tip || '正在同步行程动态…',
        loading: false
      });
    }
  },

  onShow() {
    const now = new Date();
    const todayLabel = (now.getMonth() + 1) + '月' + now.getDate() + '日  周' + '日一二三四五六'[now.getDay()];
    this.setData({ todayLabel });
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ selected: 0 });
    }
    this.fetchTrip();
  },

  fetchTrip() {
    const request = {};
    this.activeRequest = request;
    this.activeWeatherReq = null;
    if (!this.data.hasTrip) {
      this.setData({ loading: true });
    }

    api.trips.list()
      .then(async (list) => {
        if (this.activeRequest !== request) return;
        const rows = Array.isArray(list) ? list : [];
        const picked = pickTrip(rows);
        const trip = buildModel(picked);
        if (!trip) {
          const app = getApp();
          if (app && app.globalData) app.globalData.currentTripId = null;
          this.routeInfo = null;
          this.activeWeatherReq = null;
          this.setData({
            trip: null,
            hasTrip: false,
            routeLabel: '日程安排',
            routeText: '',
            offline: false,
            errorMsg: '',
            loading: false,
            tip: '还没有行程，点击上方新建旅程或让 AI 帮你规划路线。'
          });
          writeStorageAsync('voyage.trips.cache', rows);
          writeHomeCache(null);
          this.loadFeatured(request);
          return;
        }

        const app = getApp();
        if (app && app.globalData && trip.id !== undefined) app.globalData.currentTripId = trip.id;

        const [days, checklist] = await Promise.all([
          api.trips.days(trip.id).catch(() => []),
          api.checklist.list(trip.id).catch(() => [])
        ]);

        if (this.activeRequest !== request) return;
        const details = buildDynamicDetails(trip, days, null, checklist);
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

        const cur = this.data;
        const sameTrip = cur.trip &&
          String(cur.trip.id) === String(viewTrip.id) &&
          cur.trip.name === viewTrip.name &&
          cur.trip.range === viewTrip.range &&
          cur.trip.days === viewTrip.days &&
          cur.trip.badge === viewTrip.badge &&
          cur.trip.cover === viewTrip.cover;
        const sameView = sameTrip &&
          cur.hasTrip === true &&
          cur.routeLabel === details.routeLabel &&
          cur.routeText === details.routeText &&
          cur.tip === details.tip &&
          cur.offline === false &&
          cur.errorMsg === '' &&
          cur.loading === false;

        if (!sameView) {
          this.setData({
            trip: viewTrip,
            hasTrip: true,
            routeLabel: details.routeLabel,
            routeText: details.routeText,
            tip: details.tip,
            offline: false,
            errorMsg: '',
            loading: false
          });
        }
        if (!sameView) {
          writeStorageAsync('voyage.trips.cache', rows);
          writeHomeCache({
            rawTrip: picked,
            routeLabel: details.routeLabel,
            routeText: details.routeText,
            tip: details.tip,
            routeInfo
          });
        }

        // 天气作为异步增强项后台拉取，不阻塞首页首屏与切 Tab 流畅度
        if (trip.city && Date.now() >= (this.weatherCooldownUntil || 0)) {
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
    // 仅在没有行程时补充灵感，地点服务失败仍可从原入口浏览。
    try {
      const { spots } = await places.listSpots();
      if (this.activeRequest !== request) return;
      const featured = spots.filter(s => s.id && s.image).slice(0, 3)
        .map(({ id, name, city, image }) => ({ id, name, city, image }));
      this.setData({ featured });
    } catch {
      if (this.activeRequest === request) this.setData({ featured: [] });
    }
  },

  openFeatured(e) {
    const place = this.data.featured[e.currentTarget.dataset.index];
    if (place) nav.navigateTo({ url: '/subpages/spot-detail/spot-detail?source=spots&id=' + encodeURIComponent(place.id) });
  },

  explore() {
    getApp().globalData.openDiscovery = true;
    nav.switchTab({ url: '/pages/favorites/favorites' });
  },

  goCreate() {
    nav.navigateTo({ url: '/subpages/trip-edit/trip-edit' });
  },

  goPage(e) {
    const path = e.currentTarget.dataset.path;
    if (!path) return;
    // 只允许跳到本页配置过的工具页，避免 data-path 被外部数据污染时跳到任意页面
    if (!ENTRIES.some(entry => entry.path === path)) return;
    const tid = this.data.trip && this.data.trip.id;
    const needsTrip = path === '/subpages/checklist/checklist' || path === '/subpages/notes/notes';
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
    this.goDetail();
  },

  goTrips() {
    nav.switchTab({ url: '/pages/trips/trips' });
  },

  goDetail() {
    const trip = this.data.trip;
    if (trip && trip.id !== undefined && trip.id !== null) {
      const app = getApp();
      if (app && app.globalData) app.globalData.currentTripId = trip.id;
      nav.navigateTo({ url: '/subpages/trip-detail/trip-detail?tripId=' + encodeURIComponent(trip.id) });
      return;
    }
    this.goTrips();
  }
});
