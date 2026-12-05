// 行程 Tab 数据层 —— Owner: ljy
// 1) 页面只使用 normalizeTrips() 产出的视图字段，后端字段调整只改本文件；
// 2) MOCK_TRIPS 是后端未启动时的兜底数据（字段与 GET /api/trips 保持一致），
//    接口一旦调通就以接口数据为准，不再读这里的常量。

const COVER_BY_CITY = {
  贵阳: '/pages/trips/assets/img/hero_city.jpg',
  成都: '/pages/trips/assets/img/hero_chengdu.jpg'
};
const COVER_POOL = [
  '/images/story/hero-river.jpg',
  '/images/story/picnic.jpg',
  '/images/story/valley-map.jpg',
  '/images/story/chengdu-teahouse.jpg',
  '/pages/trips/assets/img/hero_city.jpg',
  '/pages/trips/assets/img/hero_chengdu.jpg'
];
const DEFAULT_COVER = '/pages/trips/assets/img/hero_city.jpg';

function coverForCity(city) {
  if (!city) return DEFAULT_COVER;
  if (COVER_BY_CITY[city]) return COVER_BY_CITY[city];
  let hash = 0;
  for (let i = 0; i < city.length; i += 1) hash = (hash * 31 + city.charCodeAt(i)) >>> 0;
  return COVER_POOL[hash % COVER_POOL.length];
}

// 后端 status：upcoming / ongoing / past，页面筛选用 ongoing / upcoming / done
const STATUS_META = {
  ongoing: { label: '进行中', filter: 'ongoing' },
  upcoming: { label: '即将出发', filter: 'upcoming' },
  past: { label: '已完成', filter: 'done' }
};

const MOCK_TRIPS = [
  {
    id: 'guiyang',
    title: '贵阳两日游',
    city: '贵阳',
    start_date: '2026-11-23',
    end_date: '2026-11-24',
    status: 'ongoing',
    cover: '/pages/trips/assets/img/hero_city.jpg'
  },
  {
    id: 'chengdu',
    title: '成都两日游',
    city: '成都',
    start_date: '2026-12-19',
    end_date: '2026-12-20',
    status: 'upcoming',
    cover: '/pages/trips/assets/img/hero_chengdu.jpg'
  }
];

function pad2(num) {
  return num < 10 ? '0' + num : '' + num;
}

// 兼容 '2026-11-20'、'2026-11-20T00:00:00Z' 与 Date 对象
function parseDate(value) {
  if (!value) return null;
  const text = String(value).slice(0, 10);
  const matched = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  const date = matched
    ? new Date(Number(matched[1]), Number(matched[2]) - 1, Number(matched[3]))
    : new Date(value);
  if (isNaN(date.getTime())) return null;
  return {
    year: date.getFullYear(),
    month: date.getMonth() + 1,
    day: date.getDate(),
    time: date.getTime()
  };
}

function diffDays(from, to) {
  return Math.round((to.time - from.time) / 86400000);
}

function formatRange(start, end) {
  if (!start) return '日期待定';
  if (!end || diffDays(start, end) === 0) {
    return start.month + '月' + start.day + '日';
  }
  const left = start.month + '月' + start.day + '日';
  const right = end.month + '月' + end.day + '日';
  return start.year === end.year ? left + ' – ' + right : start.year + '年' + left + ' – ' + right;
}

function normalizeTrip(raw, index) {
  const start = parseDate(raw.start_date || raw.startDate || raw.start);
  const end = parseDate(raw.end_date || raw.endDate || raw.end) || start;
  const totalDays = start && end ? Math.max(1, diffDays(start, end) + 1) : 1;
  const nights = Math.max(0, totalDays - 1);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  let status = STATUS_META[raw.status] ? raw.status : raw.status === 'done' ? 'past' : 'upcoming';
  if (start && end) {
    if (end.time < today) status = 'past';
    else if (start.time <= today && today <= end.time) status = 'ongoing';
    else status = 'upcoming';
  }
  const city = raw.city || raw.destination || '';
  const todayObj = parseDate(now);

  let statusText = STATUS_META[status].label;
  if (status === 'ongoing' && start && todayObj) {
    const dayNo = Math.min(totalDays, Math.max(1, diffDays(start, todayObj) + 1));
    statusText = '进行中 · 第 ' + dayNo + ' 天';
  }

  return {
    id: String(raw.id || 'trip-' + (index + 1)),
    name: raw.title || raw.name || (city ? city + '行程' : '未命名行程'),
    city,
    startMonth: start ? start.month + '月' : '',
    startDay: start ? pad2(start.day) : '',
    dateText: formatRange(start, end),
    duration: nights ? totalDays + ' 天 ' + nights + ' 晚' : totalDays + ' 天',
    totalDays,
    status,
    filter: STATUS_META[status].filter,
    statusText,
    cover: raw.cover || coverForCity(city)
  };
}

function normalizeTrips(list) {
  return (list || []).map(normalizeTrip);
}

module.exports = {
  MOCK_TRIPS,
  normalizeTrips,
  normalizeTrip,
  parseDate,
  formatRange,
  STATUS_META
};
