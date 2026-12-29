// 当日计划数据层 —— Owner: ljy
// 1) buildTrip(): 把 GET /api/trips/:id 与 GET /api/trips/:id/days 的返回统一成页面字段；
// 2) 离线仅回落本机已缓存的真实行程数据，绝不展示写死假行程；
// 3) 住宿走 api.stays（后端已落库），本地 storage 只作离线缓存。

const api = require('../../utils/api.js');
const geo = require('../../utils/geo.js');
const { catKey } = require('../../utils/category.js');

const IMG = '/images/trips/img/';
const ICON = '/images/trips/icons/';

const { coverForCity, DEFAULT_COVER } = require('../../utils/covers');

// 后端 items[] 只有分类，没有配图；这里按分类/名称映射到本地缩略图
const THUMB_RULES = [
  { test: /古镇|老街|街巷/, thumb: IMG + 'thumb_qingyan.jpg' },
  { test: /公园|湿地|河|湖/, thumb: IMG + 'thumb_huaxi.jpg' },
  { test: /山|森林|峡谷/, thumb: IMG + 'thumb_qianling.jpg' },
  { test: /楼|阁|塔|景点|人文/, thumb: IMG + 'thumb_jiaxiu.jpg' }
];

// 无缩略图时的分类图标兜底（避免空图占位）
const ICON_RULES = [
  { test: /古镇|老街|街巷/, icon: 'route' },
  { test: /公园|湿地|河|湖|山|森林/, icon: 'walk' },
  { test: /住宿|酒店|民宿/, icon: 'bed' }
];

const STAY_PREFIX = 'voyage.ljy.stay.';
const TRIP_CACHE_PREFIX = 'voyage.trip.cache.';

function readTripCache(tripId) {
  if (!tripId) return null;
  try {
    const raw = wx.getStorageSync(TRIP_CACHE_PREFIX + tripId);
    return raw && raw.rawTrip ? raw : null;
  } catch (e) {
    return null;
  }
}

function writeTripCache(tripId, rawTrip, rawDays) {
  if (!tripId || !rawTrip) return;
  const key = TRIP_CACHE_PREFIX + tripId;
  const data = {
    rawTrip,
    rawDays: Array.isArray(rawDays) ? rawDays : []
  };
  try {
    if (typeof wx.setStorage === 'function') wx.setStorage({ key, data });
    else wx.setStorageSync(key, data);
  } catch (e) {}
}

function pad2(num) {
  return num < 10 ? '0' + num : '' + num;
}

function parseDate(value) {
  if (!value) return null;
  const text = String(value).slice(0, 10);
  const matched = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  const date = matched
    ? new Date(Number(matched[1]), Number(matched[2]) - 1, Number(matched[3]))
    : new Date(value);
  if (isNaN(date.getTime())) return null;
  return { year: date.getFullYear(), month: date.getMonth() + 1, day: date.getDate() };
}

function formatRange(start, end) {
  if (!start) return '日期待定';
  const left = start.month + '月' + start.day + '日';
  if (!end) return left;
  return left + ' – ' + end.month + '月' + end.day + '日';
}

function matchThumb(category, name) {
  const text = (category || '') + (name || '');
  for (let i = 0; i < THUMB_RULES.length; i += 1) {
    if (THUMB_RULES[i].test.test(text)) return THUMB_RULES[i].thumb;
  }
  return '';
}

function matchIcon(category, name) {
  const text = (category || '') + (name || '');
  for (let i = 0; i < ICON_RULES.length; i += 1) {
    if (ICON_RULES[i].test.test(text)) return ICON_RULES[i].icon;
  }
  return 'pin';
}

function normalizePlan(item, index) {
  const name = item.name || item.title || '未命名安排';
  const category = item.category || item.type || '';
  const rawNote = item.note || item.desc || '';
  const rawImages = Array.isArray(item.images)
    ? item.images.map(s => String(s || '').trim()).filter(Boolean).slice(0, 4)
    : [];
  const images = rawImages.map(s => (typeof api.resolveUrl === 'function' ? api.resolveUrl(s) : s));
  return {
    key: String(item.id || name + '-' + index),
    id: item.id || '', // 后端 day_items.id，编辑/删除安排时用
    time: item.time || item.start_time || '',
    name,
    rawNote,
    desc: rawNote || category || '待补充说明',
    duration: item.duration == null ? '' : String(item.duration),
    category,
    catKey: catKey(category),
    rawImages,
    images,
    checked_in_at: item.checked_in_at || '',
    checkin_note: item.checkin_note || '',
    checkin_post_id: item.checkin_post_id ?? null,
    distanceText: '',
    railDistance: '',
    roadMeters: 0,
    thumb: item.cover || item.image || matchThumb(category, name),
    icon: matchIcon(category, name),
    lat: Number(item.lat || item.latitude || 0),
    lng: Number(item.lng || item.longitude || 0)
  };
}

function deriveDayRoute(plans) {
  const list = plans || [];
  if (list.length >= 2) {
    const first = list[0];
    const last = list[list.length - 1];
    return {
      from: first.name,
      to: last.name,
      summary: list.map(p => p.name).join(' → '),
      stopCount: list.length,
      duration: '',
      distance: '',
      lat: last.lat || first.lat || 0,
      lng: last.lng || first.lng || 0
    };
  }
  if (list.length === 1) {
    return {
      from: list[0].name,
      to: '',
      summary: list[0].name,
      stopCount: 1,
      duration: '',
      distance: '',
      lat: list[0].lat || 0,
      lng: list[0].lng || 0
    };
  }
  return {
    from: '',
    to: '',
    summary: '',
    stopCount: 0,
    duration: '',
    distance: '',
    lat: 0,
    lng: 0
  };
}

function formatRailDistance(meters) {
  const m = Number(meters);
  if (!Number.isFinite(m) || m <= 0) return '';
  if (m < 1000) return Math.round(m) + 'm';
  const km = Math.round((m / 1000) * 10) / 10;
  return String(km).replace(/\.0$/, '') + 'km';
}

// 交通说明（轮渡、返程、城际高铁）不是导航点，不参与段距离计算；
// 缺坐标的条目同样跳过，避免一条没坐标就把整天的距离全吞掉。
function isNavStop(p) {
  return !!p && p.catKey !== 'transit' && Number(p.lat) > 0 && Number(p.lng) > 0;
}

function navStops(plans) {
  return (Array.isArray(plans) ? plans : []).filter(isNavStop);
}

function attachPlanGaps(plans) {
  const list = Array.isArray(plans) ? plans : [];
  const navIdx = list.map((p, i) => (isNavStop(p) ? i : -1)).filter(i => i >= 0);
  const legOf = new Map();
  for (let k = 0; k + 1 < navIdx.length; k += 1) {
    const from = list[navIdx[k]];
    const to = list[navIdx[k + 1]];
    const roadM = Number(from.roadMeters) > 0 ? Number(from.roadMeters) : 0;
    const straightM = geo.haversineMeters(from, to);
    legOf.set(navIdx[k], { roadM, chosenM: roadM || straightM });
  }
  return list.map((p, idx) => {
    const leg = legOf.get(idx);
    const chosenM = leg ? leg.chosenM : 0;
    const distanceText = chosenM ? ((leg.roadM ? '约 ' : '直线约 ') + geo.formatMeters(chosenM)) : '';
    const railDistance = formatRailDistance(chosenM);
    if (p.distanceText === distanceText && p.railDistance === railDistance) return p;
    return Object.assign({}, p, { distanceText, railDistance });
  });
}

function normalizeDay(day, index) {
  const date = parseDate(day.date || day.day_date || day.start_date);
  const items = day.items || day.schedule || day.plans || [];
  const plans = attachPlanGaps(items.map(normalizePlan));
  return {
    key: String(day.id || day.key || 'd' + (index + 1)),
    id: day.id || '',
    iso: String(day.date || ''),   // 原始 YYYY-MM-DD，留给天气按日期对齐
    label: 'D' + (index + 1),
    date: date ? pad2(date.month) + '.' + pad2(date.day) : '第' + (index + 1) + '天',
    dateText: date ? date.month + '月' + date.day + '日' : '第' + (index + 1) + '天',
    weather: {
      text: day.weather || day.weather_text || day.condition || '天气待更新',
      temp: day.temp || day.temperature || '—',
      rain: day.rain || day.rain_text || ''
    },
    route: deriveDayRoute(plans),
    plans
  };
}

// 接口数据 → 页面结构（全部字段来自真实行程与每日安排）
function buildTrip(tripId, rawTrip, rawDays) {
  const raw = rawTrip || {};
  const start = parseDate(raw.start_date || raw.startDate);
  const end = parseDate(raw.end_date || raw.endDate);
  const city = raw.city || raw.destination || '';
  const name = raw.title || raw.name || (city ? city + '行程' : '我的行程');
  const days = (rawDays || []).map((day, index) => normalizeDay(day, index));

  return {
    id: tripId,
    name,
    city,
    cover: raw.cover || coverForCity(city),
    rangeText: formatRange(start, end),
    // 非空表示这个行程已开启只读分享，页面据此把入口文案改成「分享已开启」
    shareCode: raw.share_code || '',
    isPublic: !!raw.is_public,
    days
  };
}

function defaultStay(city, nights) {
  const count = Number(nights) || 0;
  const staySpan = count > 0 ? '共 ' + count + ' 晚' : '当日住宿';
  return {
    name: '',
    address: '',
    phone: '',
    note: '',
    meta: (city ? city + '市区' : '行程住宿') + ' · ' + staySpan + ' · 待添加'
  };
}

// ---------- 住宿：接口优先（api.stays），本地 storage 只作离线缓存 ----------
function normalizeStay(raw, fallback) {
  const source = raw || {};
  const base = fallback || defaultStay('', 0);
  const name = source.name || base.name || '';
  const address = source.address || base.address || '';
  return {
    id: source.id || '',
    name,
    address,
    phone: source.phone || '',
    note: source.note || '',
    lat: Number(source.lat || 0),
    lng: Number(source.lng || 0),
    meta: source.meta || base.meta || '',
    placeholderMeta: !name
  };
}

function readStayCache(tripId, fallback) {
  try {
    const saved = wx.getStorageSync(STAY_PREFIX + tripId);
    if (saved && saved.name) return normalizeStay(saved, fallback);
  } catch (e) {}
  return fallback || defaultStay('', 0);
}

function writeStayCache(tripId, stay) {
  try {
    wx.setStorageSync(STAY_PREFIX + tripId, stay);
  } catch (e) {}
}

function fetchStay(tripId, city, nights) {
  const fallback = defaultStay(city, nights);
  return api.stays
    .get(tripId)
    .then(function (raw) {
      if (!raw || !raw.name) {
        removeStayCache(tripId);
        return fallback;
      }
      const stay = normalizeStay(raw, fallback);
      writeStayCache(tripId, stay);
      return stay;
    })
    .catch(function () {
      return readStayCache(tripId, fallback);
    });
}

function persistStay(tripId, stay) {
  writeStayCache(tripId, stay);
  const payload = {
    name: stay.name,
    address: stay.address || '',
    phone: stay.phone || '',
    note: stay.note || ''
  };
  const lat = Number(stay.lat);
  const lng = Number(stay.lng);
  if (Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0)) {
    payload.lat = lat;
    payload.lng = lng;
  }
  return api.stays
    .save(tripId, payload)
    .then(function (raw) {
      const saved = normalizeStay(raw, stay);
      writeStayCache(tripId, saved);
      return { stay: saved, synced: true };
    })
    .catch(function (err) {
      return {
        stay: stay,
        synced: false,
        message: (err && err.message) || '后端未连接，已先存在本地'
      };
    });
}

function removeStayCache(tripId) {
  try {
    wx.removeStorageSync(STAY_PREFIX + tripId);
  } catch (e) {}
}

function deleteStay(tripId, city, nights) {
  removeStayCache(tripId);
  return api.stays
    .remove(tripId)
    .then(function () {
      return { stay: defaultStay(city, nights), synced: true };
    })
    .catch(function () {
      return { stay: defaultStay(city, nights), synced: false };
    });
}

// ---------- 时间轴新增：POST /api/days/:dayId/items ----------
const ADD_CATEGORIES = ['景点', '餐饮', '交通', '购物', '其他'];

function buildItemPayload(form) {
  const source = form || {};
  const name = (source.name || '').trim();
  if (!name) return { error: '请填写安排名称' };

  const time = (source.time || '').trim();
  const category = source.category || ADD_CATEGORIES[0];
  const note = (source.note || '').trim();
  const rawDuration = String(source.duration || '').trim();
  const duration = rawDuration ? (/^\d+$/.test(rawDuration) ? rawDuration + '分钟' : rawDuration) : '';

  const payload = {
    time: time,
    name: name,
    category: category,
    note: note,
    duration: duration
  };
  if (Array.isArray(source.images)) {
    payload.images = source.images
      .map(it => (typeof it === 'string' ? it : (it && it.raw)))
      .filter(Boolean)
      .slice(0, 4);
  }
  const lat = Number(source.lat);
  const lng = Number(source.lng);
  // 仅当有有效非零坐标时才提交，避免空值 0,0 污染后端坐标或覆盖已有经纬度
  if (Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0)) {
    payload.lat = lat;
    payload.lng = lng;
  }

  return { payload };
}

module.exports = {
  DEFAULT_COVER,
  ADD_CATEGORIES,
  buildTrip,
  deriveDayRoute,
  attachPlanGaps,
  isNavStop,
  navStops,
  formatRailDistance,
  readTripCache,
  writeTripCache,
  defaultStay,
  normalizeStay,
  fetchStay,
  persistStay,
  deleteStay,
  readStayCache,
  buildItemPayload,
  parseDate,
  formatRange
};
