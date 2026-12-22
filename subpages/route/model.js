// 路线与地图数据层 —— Owner: ljy
// 数据来源：高德真实路线 api.amap.direction（驾车 / 步行各自独立请求），不写死默认地点与假估算倍率。
// 坐标约定：传给高德是「经度,纬度」字符串，收到的是 { lng, lat } 对象。

const THEME = require('../../utils/theme.js');
const geo = require('../../utils/geo.js');
const ICON = '/images/trips/icons/';
const PIN_ICON = ICON + 'pin.png';

const MODES = [
  { key: 'car', label: '驾车', icon: 'car' },
  { key: 'walk', label: '步行', icon: 'walk' },
  { key: 'bike', label: '骑行', icon: 'bike' }
];

// 已走过路段统一置灰（与设计契约的中性灰一致）
const PASSED_COLOR = '#9CA3AF';

// 按天分配高对比度显著配色（避开地图底图常见的浅绿/浅蓝/浅灰）
const DAY_COLORS = [
  '#EA580C', // D1 活力橙
  '#2563EB', // D2 宝石蓝
  '#E11D48', // D3 玫瑰红
  '#7C3AED', // D4 紫罗兰
  '#059669', // D5 翡翠绿
  '#D97706', // D6 琥珀金
  '#0891B2', // D7 湖泊青
  '#BE123C'  // D8 绯红
];
const CROSS_DAY_COLOR = '#64748B';

function colorForDay(dayIndex) {
  const idx = Math.max(0, Number(dayIndex) || 0);
  return DAY_COLORS[idx % DAY_COLORS.length];
}

function isValidCoord(point) {
  const lat = Number(point && point.lat);
  const lng = Number(point && point.lng);
  return Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0);
}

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
    },
    bike: {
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

// 站间距离文案：优先高德真实里程/耗时，无数据时退回直线距离
function formatGap(segment, fromStop, toStop) {
  const seg = segment || {};
  const meters = Number(seg.distanceMeters || 0);
  if (meters > 0) {
    const distance = formatDistance(meters);
    const duration = Number(seg.durationSec || 0) ? formatDuration(seg.durationSec) : '';
    return duration ? '约 ' + distance + ' · ' + duration : '约 ' + distance;
  }
  const straight = geo.haversineMeters(fromStop, toStop);
  if (straight === null) return '';
  return '直线约 ' + geo.formatMeters(straight);
}

// 站点是否已打卡（后端 day_items.checked_in_at 非空）
function isCheckedStop(stop) {
  return !!(stop && stop.checked);
}

// 该段是否已走过：终点已打卡即视为这一段走完（起点漏打卡也不影响）
function isPassedLeg(fromStop, toStop) {
  return isCheckedStop(toStop);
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

function buildStopMarkers(stops, options) {
  const opts = options || {};
  const color = opts.color || DAY_COLORS[0];
  const prefix = opts.prefix || '';
  const activeId = opts.activeId || 0;
  return (stops || []).map((s, idx) => {
    const id = Number(s.markerId) || (idx + 1);
    const isFocused = activeId && activeId === id;
    const checked = isCheckedStop(s);
    const label = prefix ? (prefix + '-' + (idx + 1)) : String(idx + 1);
    return {
      id,
      latitude: Number(s.lat),
      longitude: Number(s.lng),
      iconPath: PIN_ICON,
      width: isFocused ? 32 : 26,
      height: isFocused ? 38 : 32,
      zIndex: isFocused ? 20 : idx + 1,
      callout: {
        content: (checked ? '✓ ' : '') + label + ' ' + s.name,
        color: '#FFFFFF',
        fontSize: isFocused ? 13 : 12,
        borderRadius: 12,
        bgColor: isFocused ? '#111827' : (checked ? PASSED_COLOR : (s.color || color)),
        borderWidth: 2,
        borderColor: '#FFFFFF',
        padding: isFocused ? 8 : 6,
        display: 'ALWAYS'
      }
    };
  });
}

function buildRoutePolyline(points, color, dashed) {
  if (!Array.isArray(points) || points.length < 2) return null;
  const lineColor = color || DAY_COLORS[0];
  return {
    points,
    color: lineColor,
    width: dashed ? 5 : 8,
    borderColor: '#FFFFFF',
    borderWidth: dashed ? 1 : 2,
    dottedLine: !!dashed,
    arrowLine: true
  };
}

function buildConnectorPolyline(fromStop, toStop) {
  if (!isValidCoord(fromStop) || !isValidCoord(toStop)) return null;
  return {
    points: [
      { latitude: Number(fromStop.lat), longitude: Number(fromStop.lng) },
      { latitude: Number(toStop.lat), longitude: Number(toStop.lng) }
    ],
    color: CROSS_DAY_COLOR,
    width: 4,
    dottedLine: true,
    arrowLine: true
  };
}

function buildOverviewMarkersAndLines(days, options) {
  const opts = options || {};
  const activeId = opts.activeId || 0;
  const roadMap = opts.roadMap || {};
  const markers = [];
  const polylines = [];
  const includePoints = [];
  let prevLastStop = null;
  let seqId = 1;

  (days || []).forEach((day, dIdx) => {
    const color = day.color || colorForDay(dIdx);
    const located = (day.stops || []).filter(isValidCoord);
    if (!located.length) return;

    if (prevLastStop) {
      const connector = buildConnectorPolyline(prevLastStop, located[0]);
      if (connector) polylines.push(connector);
    }

    const tagged = located.map((s, sIdx) => {
      const markerId = s.markerId || seqId;
      seqId += 1;
      includePoints.push({ latitude: Number(s.lat), longitude: Number(s.lng) });
      return Object.assign({}, s, { markerId, color, label: day.label + '-' + (sIdx + 1) });
    });

    tagged.forEach((s) => {
      const isFocused = activeId && activeId === s.markerId;
      const checked = isCheckedStop(s);
      markers.push({
        id: s.markerId,
        latitude: Number(s.lat),
        longitude: Number(s.lng),
        iconPath: PIN_ICON,
        width: isFocused ? 32 : 26,
        height: isFocused ? 38 : 32,
        zIndex: isFocused ? 30 : s.markerId,
        callout: {
          content: (checked ? '✓ ' : '') + s.label + ' ' + s.name,
          color: '#FFFFFF',
          fontSize: isFocused ? 13 : 12,
          borderRadius: 12,
          bgColor: isFocused ? '#111827' : (checked ? PASSED_COLOR : color),
          borderWidth: 2,
          borderColor: '#FFFFFF',
          padding: isFocused ? 8 : 6,
          display: 'ALWAYS'
        }
      });
    });

    for (let i = 0; i < located.length - 1; i += 1) {
      const legKey = day.id + ':' + i;
      const road = roadMap[legKey];
      // 已走过路段统一置灰，未走路段保留按天配色
      const legColor = isPassedLeg(located[i], located[i + 1]) ? PASSED_COLOR : color;
      const line = road && road.points && road.points.length >= 2
        ? buildRoutePolyline(road.points, legColor, false)
        : buildRoutePolyline([
            { latitude: Number(located[i].lat), longitude: Number(located[i].lng) },
            { latitude: Number(located[i + 1].lat), longitude: Number(located[i + 1].lng) }
          ], legColor, true);
      if (line) polylines.push(line);
    }

    prevLastStop = located[located.length - 1];
  });

  return { markers, polylines, includePoints };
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
        color: THEME.BRAND,
        fontSize: 12,
        borderRadius: 8,
        bgColor: THEME.BG_SURFACE,
        borderWidth: 1,
        borderColor: THEME.BORDER_HAIRLINE,
        padding: 6,
        display: 'ALWAYS'
      }
    });
  };

  push(fromPoint, fromName, THEME.BRAND, 1);
  push(toPoint, toName, THEME.BRAND_MUTED, 2);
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
  DAY_COLORS,
  CROSS_DAY_COLOR,
  PASSED_COLOR,
  colorForDay,
  isValidCoord,
  DEFAULT_ROUTE,
  buildPaths,
  buildMarkers,
  buildStopMarkers,
  buildRoutePolyline,
  buildConnectorPolyline,
  buildOverviewMarkersAndLines,
  parseDirection,
  withDirection,
  formatCoord,
  formatGap,
  isCheckedStop,
  isPassedLeg,
  formatDuration,
  formatDistance,
  parseQuery
};
