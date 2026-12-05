// 路线与地图数据层 —— Owner: ljy
// 数据来源：高德真实路线 api.amap.direction（驾车 / 步行各自独立请求），不写死默认地点与假估算倍率。
// 坐标约定：传给高德是「经度,纬度」字符串，收到的是 { lng, lat } 对象。

const THEME = require('../../utils/theme.js');
const ICON = '/pages/trips/assets/icons/';
const PIN_ICON = ICON + 'pin.png';

const MODES = [
  { key: 'car', label: '驾车', iconOff: ICON + 'car.png', iconOn: ICON + 'car.png' },
  { key: 'walk', label: '步行', iconOff: ICON + 'walk.png', iconOn: ICON + 'walk.png' }
];

const DEFAULT_ROUTE = {
  from: '',
  to: '',
  city: '',
  duration: '待获取',
  distance: '待获取',
  lat: 0,
  lng: 0,
  address: ''
};

function buildPaths(car) {
  const source = car || {};
  return {
    car: {
      duration: source.duration || DEFAULT_ROUTE.duration,
      distance: source.distance || DEFAULT_ROUTE.distance
    },
    walk: {
      duration: DEFAULT_ROUTE.duration,
      distance: DEFAULT_ROUTE.distance
    }
  };
}

// ---------- 高德返回值格式化（后端已把 distance/duration 转成米/秒） ----------
function formatDuration(seconds) {
  const total = Math.round(Number(seconds) || 0);
  if (!total) return '待获取';
  if (total >= 3600) {
    const hours = Math.floor(total / 3600);
    const minutes = Math.round((total % 3600) / 60);
    return minutes ? hours + ' 小时 ' + minutes + ' 分钟' : hours + ' 小时';
  }
  return Math.max(1, Math.round(total / 60)) + ' 分钟';
}

function formatDistance(meters) {
  const total = Number(meters) || 0;
  if (!total) return '待获取';
  if (total >= 1000) {
    const km = Math.round((total / 1000) * 10) / 10;
    return km + ' 公里';
  }
  return Math.round(total) + ' 米';
}

function formatCoord(point) {
  const source = point || {};
  return Number(source.lng || 0).toFixed(6) + ',' + Number(source.lat || 0).toFixed(6);
}

// 把 direction 返回的 paths[0] 转成页面字段 + 地图折线点
function parseDirection(data) {
  const body = data || {};
  const path = (body.paths && body.paths[0]) || {};
  const points = [];

  (path.steps || []).forEach(function (step) {
    String(step.path || '')
      .split(';')
      .forEach(function (pair) {
        const bits = pair.split(',');
        if (bits.length !== 2) return;
        const lng = Number(bits[0]);
        const lat = Number(bits[1]);
        if (lng && lat) points.push({ latitude: lat, longitude: lng });
      });
  });

  return {
    mode: body.mode || '',
    durationSec: Number(path.duration || 0),
    distanceMeters: Number(path.distance || 0),
    duration: formatDuration(path.duration),
    distance: formatDistance(path.distance),
    points
  };
}

function buildStopMarkers(stops) {
  return (stops || []).map((s, idx) => ({
    id: idx + 1,
    latitude: Number(s.lat),
    longitude: Number(s.lng),
    iconPath: PIN_ICON,
    width: 26,
    height: 32,
    callout: {
      content: (idx + 1) + '. ' + s.name,
      color: THEME.INK_GREEN,
      fontSize: 11,
      borderRadius: 10,
      bgColor: THEME.CARD,
      borderWidth: 1,
      borderColor: THEME.LINE,
      padding: 6,
      display: 'ALWAYS'
    }
  }));
}

// 用真实路线覆盖某个模式（不修改入参）
function withDirection(paths, mode, parsed) {
  const next = Object.assign({}, paths);
  next[mode] = { duration: parsed.duration, distance: parsed.distance };
  return next;
}

// 地图标记（微信原生 <map>，不需要 key）
function buildMarkers(fromPoint, toPoint, fromName, toName) {
  const list = [];
  const push = (point, name, color, id) => {
    if (!point || !point.lat || !point.lng) return;
    list.push({
      id,
      latitude: Number(point.lat),
      longitude: Number(point.lng),
      iconPath: PIN_ICON,
      width: 26,
      height: 32,
      callout: {
        content: name,
        color: THEME.INK_GREEN,
        fontSize: 11,
        borderRadius: 10,
        bgColor: THEME.CARD,
        borderWidth: 1,
        borderColor: THEME.LINE,
        padding: 6,
        display: 'ALWAYS'
      }
    });
  };

  push(fromPoint, fromName, THEME.INK_GREEN, 1);
  push(toPoint, toName, THEME.OLIVE, 2);
  return list;
}

// 解析当日计划传过来的参数
function parseQuery(options) {
  const params = options || {};
  const decode = (value, fallback) => (value ? decodeURIComponent(value) : fallback);

  const from = decode(params.from, DEFAULT_ROUTE.from);
  const to = decode(params.to, DEFAULT_ROUTE.to);
  const city = decode(params.city, DEFAULT_ROUTE.city);
  const duration = decode(params.duration, DEFAULT_ROUTE.duration);
  const distance = decode(params.distance, DEFAULT_ROUTE.distance);

  return {
    from,
    to,
    city,
    paths: buildPaths({ duration, distance }),
    target: {
      name: to,
      lat: Number(params.lat) || 0,
      lng: Number(params.lng) || 0,
      address: decode(params.address, '')
    }
  };
}

module.exports = {
  MODES,
  DEFAULT_ROUTE,
  buildPaths,
  buildMarkers,
  buildStopMarkers,
  parseDirection,
  withDirection,
  formatCoord,
  formatDuration,
  formatDistance,
  parseQuery
};
