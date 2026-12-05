// 离线示例保留原有存储格式，与服务端数据分开读写。
const STORAGE_KEY = 'voyage.csh.v1';
const CACHE_PREFIX = 'voyage.csh.cache.';
const spots = [{
  id: 'kuanzhai',
  name: '宽窄巷子',
  city: '成都',
  category: '街区',
  description: '川西老街与茶馆小巷',
  address: '成都市青羊区金河路口宽窄巷子',
  openingHours: '全天开放',
  ticketPrice: '免费',
  image: '/images/story/chengdu-teahouse.jpg',
  latitude: 30.6635,
  longitude: 104.0531,
  source: 'local'
}, {
  id: 'jiaxiu',
  name: '甲秀楼',
  city: '贵阳',
  category: '人文景点',
  description: '临河古楼',
  address: '贵阳市南明区',
  openingHours: '待核验',
  ticketPrice: '待核验',
  image: '/pages/favorites/assets/jiaxiu.jpg',
  // 照片 Thehistorianisaac，CC0。https://commons.wikimedia.org/wiki/File:Jiaxiu_pavilion.jpg
  // 示例坐标用于演示，正式数据由地点接口提供。
  latitude: 26.5749,
  longitude: 106.7153,
  source: 'local'
}];
const trips = [{
  id: 'demo-trip-1',
  name: '三日漫游（离线示例）',
  days: [
    { id: '2026-11-20', label: '第1天 · 11月20日' },
    { id: '2026-11-21', label: '第2天 · 11月21日' }
  ]
}, {
  id: 'demo-trip-2',
  name: '周末短途（离线示例）',
  days: [
    { id: '2026-11-28', label: '第1天 · 11月28日' },
    { id: '2026-11-29', label: '第2天 · 11月29日' }
  ]
}];

function readState() {
  const value = wx.getStorageSync(STORAGE_KEY);
  if (value === '' || value === undefined || value === null) {
    return {
      favorites: ['kuanzhai', 'jiaxiu'],
      joins: [{ tripId: 'demo-trip-1', dayId: '2026-11-20', spotId: 'kuanzhai' }]
    };
  }
  if (typeof value !== 'object' || !Array.isArray(value.favorites) || !Array.isArray(value.joins)) {
    throw new Error('本地数据读取失败，请稍后重试');
  }
  return value;
}

function getSpot(id) {
  return spots.find(spot => spot.id === id) || null;
}

function getFavorites() {
  const state = readState();
  return spots.filter(spot => state.favorites.indexOf(spot.id) >= 0);
}

function setFavorite(id, favorite) {
  if (!getSpot(id)) throw new Error('地点不存在');
  const state = readState();
  state.favorites = state.favorites.filter(spotId => spotId !== id);
  if (favorite) state.favorites.push(id);
  wx.setStorageSync(STORAGE_KEY, state);
}

function getTripChoices(spotId) {
  const state = readState();
  return trips.map(trip => ({
    id: trip.id,
    name: trip.name,
    days: trip.days.map(day => ({
      id: day.id,
      label: day.label,
      joined: state.joins.some(join => join && join.tripId === trip.id && join.dayId === day.id && join.spotId === spotId)
    }))
  }));
}

function joinTrip(spotId, tripId, dayId) {
  if (!getSpot(spotId)) throw new Error('地点不存在');
  const trip = trips.find(item => item.id === tripId);
  if (!trip || !trip.days.some(day => day.id === dayId)) throw new Error('请选择有效的行程日期');
  const state = readState();
  const exists = state.joins.some(join => join && join.tripId === tripId && join.dayId === dayId && join.spotId === spotId);
  if (exists) return false;
  state.joins.push({ tripId, dayId, spotId });
  wx.setStorageSync(STORAGE_KEY, state);
  return true;
}

function clearCache() {
  // 仅清理本模块临时缓存，保留收藏、加入记录、登录和其他模块的数据。
  const keys = wx.getStorageInfoSync().keys;
  keys.filter(key => key.indexOf(CACHE_PREFIX) === 0).forEach(key => wx.removeStorageSync(key));
}

module.exports = { spots, getSpot, getFavorites, setFavorite, getTripChoices, joinTrip, clearCache };
