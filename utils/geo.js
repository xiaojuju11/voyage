// 地理计算工具 —— Owner: ljy
// 纯函数，不发任何请求；路线页（站间距离、到达判定）与时间轴共用。

const EARTH_RADIUS_M = 6378137; // WGS84 长半轴，米
const ARRIVE_RADIUS_M = 250; // 到达阈值：进入 250 米视为已到达

function toRad(value) {
  return (Number(value) || 0) * Math.PI / 180;
}

// 有效坐标：经纬度都是有限数字，且不是 (0,0) 这种缺省占位
function isValidPoint(point) {
  if (!point) return false;
  const lat = Number(point.lat);
  const lng = Number(point.lng);
  return Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0);
}

// 球面距离（米），坐标无效时返回 null；四舍五入到整米
function haversineMeters(a, b) {
  if (!isValidPoint(a) || !isValidPoint(b)) return null;
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const dLat = lat2 - lat1;
  const dLng = toRad(b.lng) - toRad(a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  const unit = 2 * Math.asin(Math.min(1, Math.sqrt(h)));
  return Math.round(unit * EARTH_RADIUS_M);
}

// 距离格式化：850 米 / 2.4 公里；无效或 0 返回空串，便于模板里 wx:if 判断
function formatMeters(meters) {
  const total = Number(meters);
  if (!Number.isFinite(total) || total <= 0) return '';
  if (total < 1000) return Math.round(total) + ' 米';
  const km = Math.round((total / 1000) * 10) / 10;
  return String(km).replace(/\.0$/, '') + ' 公里';
}

// 是否已到达目标点（默认 250 米内）
function isArrived(current, target, radiusMeters) {
  const radius = Number.isFinite(Number(radiusMeters)) && Number(radiusMeters) > 0
    ? Number(radiusMeters)
    : ARRIVE_RADIUS_M;
  const distance = haversineMeters(current, target);
  return distance !== null && distance <= radius;
}

module.exports = {
  EARTH_RADIUS_M,
  ARRIVE_RADIUS_M,
  isValidPoint,
  haversineMeters,
  formatMeters,
  isArrived
};
