// 路线与地图数据层 —— Owner: ljy
// 后端暂未提供路线耗时接口：驾车数据来自行程 /api/trips/:id/days 的 route 字段，
// 步行按驾车数据估算（仅用于 UI 演示），接口就绪后替换 buildPaths() 即可。

const ICON = '/pages/trips/assets/icons/';

const MODES = [
  { key: 'car', label: '驾车', iconOff: ICON + 'car.png', iconOn: ICON + 'car_w.png' },
  { key: 'walk', label: '步行', iconOff: ICON + 'walk.png', iconOn: ICON + 'walk_w.png' }
];

const DEFAULT_ROUTE = {
  from: '贵阳北站',
  to: '甲秀楼',
  duration: '25 分钟',
  distance: '10 公里',
  lat: 26.5729,
  lng: 106.7042,
  address: '贵阳市南明区翠微巷 8 号'
};

function parseNumber(text) {
  const matched = /([\d.]+)/.exec(String(text || ''));
  return matched ? Number(matched[1]) : 0;
}

function estimateWalkDuration(duration) {
  const minutes = parseNumber(duration);
  return minutes ? Math.max(10, Math.round(minutes * 2.1)) + ' 分钟' : '待估算';
}

function estimateWalkDistance(distance) {
  const km = parseNumber(distance);
  return km ? Math.round(km * 0.34 * 10) / 10 + ' 公里' : '待估算';
}

function buildPaths(car) {
  const source = car || {};
  return {
    car: {
      duration: source.duration || DEFAULT_ROUTE.duration,
      distance: source.distance || DEFAULT_ROUTE.distance
    },
    walk: {
      duration: estimateWalkDuration(source.duration || DEFAULT_ROUTE.duration),
      distance: estimateWalkDistance(source.distance || DEFAULT_ROUTE.distance)
    }
  };
}

// 解析当日计划传过来的参数，缺省时用默认示例
function parseQuery(options) {
  const params = options || {};
  const decode = (value, fallback) =>
    value ? decodeURIComponent(value) : fallback;

  const from = decode(params.from, DEFAULT_ROUTE.from);
  const to = decode(params.to, DEFAULT_ROUTE.to);
  const duration = decode(params.duration, DEFAULT_ROUTE.duration);
  const distance = decode(params.distance, DEFAULT_ROUTE.distance);

  return {
    from,
    to,
    paths: buildPaths({ duration, distance }),
    target: {
      name: to,
      lat: Number(params.lat) || DEFAULT_ROUTE.lat,
      lng: Number(params.lng) || DEFAULT_ROUTE.lng,
      address: decode(params.address, DEFAULT_ROUTE.address)
    }
  };
}

module.exports = {
  MODES,
  DEFAULT_ROUTE,
  buildPaths,
  parseQuery
};
