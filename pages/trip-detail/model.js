// 当日计划数据层 —— Owner: ljy
// 1) buildTrip(): 把 GET /api/trips/:id 与 GET /api/trips/:id/days 的返回统一成页面字段；
// 2) MOCK_TRIPS: 后端未启动时的兜底行程（结构与接口一致，接口调通后不再使用）；
// 3) 住宿没有后端接口，按行程 id 存在本地 storage（见 getStay / saveStay）。

const IMG = '/pages/trips/assets/img/';
const ICON = '/pages/trips/assets/icons/';

const COVER_BY_CITY = {
  贵阳: IMG + 'hero_city.jpg',
  成都: IMG + 'hero_chengdu.jpg'
};
const DEFAULT_COVER = IMG + 'hero_city.jpg';

// 后端 items[] 只有分类，没有配图；这里按分类/名称映射到本地缩略图
const THUMB_RULES = [
  { test: /古镇|老街|街巷/, thumb: IMG + 'thumb_qingyan.jpg' },
  { test: /公园|湿地|河|湖/, thumb: IMG + 'thumb_huaxi.jpg' },
  { test: /山|森林|峡谷/, thumb: IMG + 'thumb_qianling.jpg' },
  { test: /楼|阁|塔|景点|人文/, thumb: IMG + 'thumb_jiaxiu.jpg' }
];

// 无缩略图时的分类图标兜底（避免空图占位）
const ICON_RULES = [
  { test: /古镇|老街|街巷/, icon: ICON + 'route.png' },
  { test: /公园|湿地|河|湖|山|森林/, icon: ICON + 'walk.png' },
  { test: /住宿|酒店|民宿/, icon: ICON + 'bed.png' }
];

const MOCK_TRIPS = {
  guiyang: {
    name: '贵阳两日游',
    city: '贵阳',
    startDate: '2026-11-23',
    endDate: '2026-11-24',
    route: { from: '贵阳北站', to: '甲秀楼', duration: '25 分钟', distance: '10 公里' },
    days: [
      {
        key: 'd1', date: '2026-11-23',
        weather: { text: '小雨', temp: '11–16℃', rain: '白天降水概率 70%' },
        route: { from: '贵阳北站', to: '甲秀楼', duration: '25 分钟', distance: '10 公里' },
        plans: [
          { time: '09:30–11:30', name: '甲秀楼', desc: '临河古楼', category: '人文景点' },
          { time: '13:30–16:30', name: '青岩古镇', desc: '古镇街巷', category: '古镇' }
        ]
      },
      {
        key: 'd2', date: '2026-11-24',
        weather: { text: '多云', temp: '12–18℃', rain: '白天降水概率 20%' },
        route: { from: '贵阳市区', to: '花溪公园', duration: '28 分钟', distance: '12 公里' },
        plans: [
          { time: '09:00–11:00', name: '花溪公园', desc: '河畔散步', category: '公园' },
          { time: '14:00–16:30', name: '黔灵山公园', desc: '山中湖景', category: '公园' }
        ]
      }
    ]
  },
  chengdu: {
    name: '成都两日游',
    city: '成都',
    startDate: '2026-12-19',
    endDate: '2026-12-20',
    route: { from: '成都东站', to: '宽窄巷子', duration: '32 分钟', distance: '8.6 公里' },
    days: [
      {
        key: 'd1', date: '2026-12-19',
        weather: { text: '阴', temp: '9–14℃', rain: '白天降水概率 30%' },
        route: { from: '成都东站', to: '宽窄巷子', duration: '32 分钟', distance: '8.6 公里' },
        plans: [
          { time: '10:00–12:00', name: '宽窄巷子', desc: '川西老街', category: '老街' },
          { time: '14:30–16:30', name: '人民公园', desc: '茶馆河畔', category: '公园' }
        ]
      },
      {
        key: 'd2', date: '2026-12-20',
        weather: { text: '多云', temp: '8–15℃', rain: '白天降水概率 15%' },
        route: { from: '成都市区', to: '大熊猫繁育基地', duration: '40 分钟', distance: '16 公里' },
        plans: [
          { time: '09:00–12:00', name: '大熊猫繁育基地', desc: '山间园区', category: '景点' },
          { time: '15:00–17:30', name: '锦里古街', desc: '夜色街巷', category: '老街' }
        ]
      }
    ]
  }
};

const DEFAULT_TRIP_ID = 'guiyang';
const STAY_PREFIX = 'voyagr.ljy.stay.';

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
  return ICON + 'pin.png';
}

function normalizePlan(item, index) {
  const name = item.name || item.title || '未命名安排';
  const category = item.category || item.type || '';
  return {
    key: String(item.id || name + '-' + index),
    time: item.time || item.start_time || '',
    name,
    desc: item.note || item.desc || category || '待补充说明',
    category,
    thumb: item.cover || item.image || matchThumb(category, name),
    icon: matchIcon(category, name),
    lat: Number(item.lat || item.latitude || 0),
    lng: Number(item.lng || item.longitude || 0)
  };
}

function normalizeRoute(route, fallback) {
  const source = route || {};
  const base = fallback || {};
  return {
    from: source.from || source.start || base.from || '',
    to: source.to || source.end || base.to || '',
    duration: source.duration || source.time || base.duration || '待估算',
    distance: source.distance || source.km || base.distance || '待估算',
    lat: Number(source.lat || base.lat || 0),
    lng: Number(source.lng || base.lng || 0)
  };
}

function normalizeDay(day, index, fallbackTrip) {
  const date = parseDate(day.date || day.day_date || day.start_date);
  const items = day.items || day.schedule || day.plans || [];
  return {
    key: String(day.id || day.key || 'd' + (index + 1)),
    id: day.id || '',
    label: 'D' + (index + 1),
    date: date ? pad2(date.month) + '.' + pad2(date.day) : '第' + (index + 1) + '天',
    dateText: date ? date.month + '月' + date.day + '日' : '第' + (index + 1) + '天',
    weather: {
      text: day.weather || day.weather_text || day.condition || '天气待更新',
      temp: day.temp || day.temperature || '—',
      rain: day.rain || day.rain_text || ''
    },
    route: normalizeRoute(day.route, fallbackTrip && fallbackTrip.route),
    plans: items.map(normalizePlan)
  };
}

// 接口数据 → 页面结构；接口缺字段时用兜底行程补齐
function buildTrip(tripId, rawTrip, rawDays) {
  const raw = rawTrip || {};
  const mockMeta = MOCK_TRIPS[tripId] || {};
  const start = parseDate(raw.start_date || raw.startDate || mockMeta.startDate);
  const end = parseDate(raw.end_date || raw.endDate || mockMeta.endDate);
  const city = raw.city || raw.destination || mockMeta.city || '';
  const name = raw.title || raw.name || mockMeta.name || '我的行程';
  const cover = raw.cover || mockMeta.cover;

  const fallbackRoute = {
    from: city ? city + '站' : '出发地',
    to: '待定',
    duration: '待估算',
    distance: '待估算',
    lat: 0,
    lng: 0
  };
  const days = (rawDays || []).map((day, index) => normalizeDay(day, index, { route: fallbackRoute }));
  const firstPlan = days[0] && days[0].plans[0];
  const route = days[0] && days[0].route.from ? days[0].route : fallbackRoute;
  if (!route.to || route.to === '待定') {
    route.to = firstPlan ? firstPlan.name : '待定';
    route.lat = firstPlan ? firstPlan.lat : route.lat;
    route.lng = firstPlan ? firstPlan.lng : route.lng;
  }

  return {
    id: tripId,
    name,
    city,
    cover: cover || COVER_BY_CITY[city] || DEFAULT_COVER,
    rangeText: formatRange(start, end),
    route,
    days
  };
}

// 本地兜底行程：结构与 buildTrip() 的产物一致，走同一套页面渲染
function getMockTrip(tripId) {
  const source = MOCK_TRIPS[tripId] || MOCK_TRIPS[DEFAULT_TRIP_ID];
  const fallback = {
    name: '我的行程',
    city: '',
    route: source.route,
    days: []
  };
  const shapes = source.days.map((day, index) => normalizeDay(day, index, fallback));
  const start = parseDate(source.startDate);
  const end = parseDate(source.endDate);
  return {
    id: tripId || DEFAULT_TRIP_ID,
    name: source.name,
    city: source.city,
    cover: COVER_BY_CITY[source.city] || DEFAULT_COVER,
    rangeText: formatRange(start, end),
    route: normalizeRoute(source.route),
    days: shapes
  };
}

function defaultStay(city) {
  return {
    name: '',
    address: '',
    phone: '',
    note: '',
    meta: (city || '目的地') + '市区 · 第 1 晚待添加'
  };
}

function getStay(tripId, fallback) {
  try {
    const saved = wx.getStorageSync(STAY_PREFIX + tripId);
    if (saved && saved.name) return saved;
  } catch (e) {}
  return fallback || defaultStay('');
}

function saveStay(tripId, stay) {
  try {
    wx.setStorageSync(STAY_PREFIX + tripId, stay);
  } catch (e) {}
}

module.exports = {
  DEFAULT_TRIP_ID,
  buildTrip,
  getMockTrip,
  defaultStay,
  getStay,
  saveStay,
  parseDate,
  formatRange
};
