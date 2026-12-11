// 当前行程解析与跨页缓存一致性管理 —— 统一选定规则与清理边界。
const api = require('./api.js');
const { isoOf, parseISO, midnight } = require('./date.js');

const TRIPS_CACHE_KEY = 'voyage.trips.cache';
const HOME_CACHE_KEY = 'voyage.home.cache';

// 统一「进行中 → 最近即将出发 → 第一条」的行程挑选规则
function pickActiveTrip(list) {
  if (!Array.isArray(list) || !list.length) return null;
  const today = isoOf(midnight(new Date()));
  let ongoing = null;
  let upcoming = null;
  let upcomingStart = '';
  list.forEach((t) => {
    const sDate = parseISO(t && (t.start_date || t.startDate));
    if (!sDate) return;
    const eDate = parseISO(t && (t.end_date || t.endDate)) || sDate;
    const s = isoOf(midnight(sDate));
    const e = isoOf(midnight(eDate));
    if (!ongoing && s <= today && today <= e) ongoing = t;
    if (s > today && (!upcoming || s < upcomingStart)) {
      upcoming = t;
      upcomingStart = s;
    }
  });
  return ongoing || upcoming || list[0];
}

// 写操作（新建/修改/删除行程、变更日程/成员/账目）后统一清理关联本地缓存，防止多页读到过期数据
function invalidateTripCaches(tripId) {
  if (typeof api.clearCache === 'function') api.clearCache(false);
  const keys = [HOME_CACHE_KEY, TRIPS_CACHE_KEY];
  if (tripId !== undefined && tripId !== null && tripId !== '') {
    const tid = String(tripId);
    keys.push(
      'voyage.trip.cache.' + tid,
      'voyage.ljy.stay.' + tid,
      'voyage.budget.cache.' + tid,
      'voyage.settlement.cache.' + tid,
      'voyage.checklist.cache.' + tid,
      'voyage.members.cache.' + tid
    );
  }
  keys.forEach((k) => {
    try { wx.removeStorageSync(k); } catch (e) {}
  });
}

/**
 * 解析当前行程 id、标题、行程对象与全量行程列表。
 * @param {string|number} [preferredId] 页面已选中的行程 id（如 URL 传入的 tripId）
 * @param {string} [defaultTitle='当前行程'] 无行程数据时的标题兜底
 * @param {object} [options] { skipListWhenKnown: true } 已知 id 时不再请求列表
 * @returns {Promise<{tid: string|number|null, title: string, trip: object|null, trips: array}>}
 */
async function resolveCurrentTrip(preferredId, defaultTitle, options) {
  const app = getApp();
  const globalId = app && app.globalData ? app.globalData.currentTripId : null;
  const rawPreferred = preferredId || globalId;
  const title = defaultTitle || '当前行程';
  const opts = options || {};

  if (opts.skipListWhenKnown && rawPreferred) {
    return { tid: rawPreferred, title, trip: null, trips: [] };
  }

  // 列表请求失败时向上抛出，由调用页自己的 catch 统一处理离线缓存
  const rawList = await api.trips.list();
  const trips = Array.isArray(rawList) ? rawList : [];
  try {
    if (typeof wx.setStorage === 'function') wx.setStorage({ key: TRIPS_CACHE_KEY, data: trips });
    else wx.setStorageSync(TRIPS_CACHE_KEY, trips);
  } catch (e) {}

  if (!trips.length) {
    if (app && app.globalData) app.globalData.currentTripId = null;
    return { tid: null, title, trip: null, trips: [] };
  }

  const target = (rawPreferred && trips.find(t => String(t.id) === String(rawPreferred))) || pickActiveTrip(trips);
  const tid = target.id;
  if (app && app.globalData) app.globalData.currentTripId = tid;
  return { tid, title: target.title || target.city || title, trip: target, trips };
}

module.exports = { resolveCurrentTrip, pickActiveTrip, invalidateTripCaches, TRIPS_CACHE_KEY };
