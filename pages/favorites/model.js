const api = require('../../utils/api');
const auth = require('../../utils/auth');
const local = require('./local');

// 列表接口统一返回 { list, total, limit, offset, hasMore }；
// 这里顺手兼容旧版直接返回数组的形态，避免后端没更新时页面白屏。
const pickList = res => (Array.isArray(res) ? res : (res && res.list) || []);

// 首屏可能早于 App 的静默登录。登录完成后让当前页面重新读取。
function onLoginReady(callback) {
  if (auth.getToken()) return () => {};
  const app = getApp();
  const previous = app.userInfoReadyCallback;
  function ready(user) {
    unsubscribe();
    if (previous) previous.call(app, user);
    callback();
  }
  function unsubscribe() {
    if (app.userInfoReadyCallback === ready) app.userInfoReadyCallback = previous;
  }
  app.userInfoReadyCallback = ready;
  return unsubscribe;
}

function coordinate(value, max) {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const number = Number(value);
  return String(value).trim() && Number.isFinite(number) && Math.abs(number) <= max ? number : null;
}

function normalizeSpot(row, source) {
  const location = row.location || {};
  const name = row.name || row.spot_name || '未命名地点';
  const photo = Array.isArray(row.photos) ? row.photos[0] : null;
  const photoUrl = typeof photo === 'string' ? photo : photo && photo.url;
  const sample = local.spots.find(spot => spot.name === name);
  return {
    id: row.id == null ? '' : String(row.id),
    spotId: row.id,
    source,
    name,
    city: row.city || '',
    address: row.address || '',
    category: row.category || '地点',
    description: row.description || row.address || row.note || '',
    openingHours: row.hours || '',
    ticketPrice: row.ticket || '',
    rating: row.rating == null || row.rating === '' ? '' : String(row.rating),
    phone: row.tel || row.phone || '',
    image: row.cover || row.image || photoUrl || (sample && sample.image) || '',
    latitude: coordinate(location.lat ?? row.lat ?? row.latitude, 90),
    longitude: coordinate(location.lng ?? row.lng ?? row.longitude, 180)
  };
}

function localFavorites() {
  return {
    spots: local.getFavorites().map(spot => ({ ...spot, favoriteId: spot.id })),
    offline: true
  };
}

async function getFavorites(offlineOnly = false) {
  if (offlineOnly || !auth.getToken()) return localFavorites();
  try {
    const rows = pickList(await api.spots.favorites({ limit: 100 }));
    return {
      spots: rows.map(row => ({
        ...normalizeSpot({ ...row, id: row.spot_id }, 'spots'),
        favoriteId: String(row.favorite_id ?? row.id)
      })),
      offline: false
    };
  } catch (error) {
    return localFavorites();
  }
}

async function setFavorite(spot, favorite, favoriteId) {
  if (spot.source === 'local') {
    local.setFavorite(spot.id, favorite);
    return favorite ? spot.id : '';
  }
  if (!favorite) {
    await api.spots.removeFavorite(favoriteId);
    return '';
  }
  const saved = await api.spots.addFavorite({ spot_id: spot.spotId });
  return saved ? String(saved.favorite_id ?? saved.id ?? '') : '';
}

async function listSpots() {
  try {
    const rows = pickList(await api.spots.list({ limit: 40 }));
    return { spots: rows.map(row => normalizeSpot(row, 'spots')), offline: false };
  } catch (error) {
    return { spots: local.spots, offline: true };
  }
}

async function getSpot({ id, name, source }) {
  if (source === 'amap') {
    const row = await api.amap.detail(id);
    return row ? normalizeSpot(row, 'amap') : null;
  }
  const sample = local.getSpot(id) || local.spots.find(spot => spot.name === name);
  try {
    let spotId = id;
    if (!spotId || source === 'local' || (!source && sample && sample.id === spotId)) {
      const query = name || (sample && sample.name);
      const matches = pickList(await api.spots.list({ q: query, limit: 5 }));
      const match = matches.find(row => row.name === query);
      if (!match) return null;
      spotId = match.id;
    }
    const row = await api.spots.get(spotId);
    return row ? normalizeSpot(row, 'spots') : null;
  } catch (error) {
    if (sample) return sample;
    throw error;
  }
}

async function searchPlaces(keyword, city) {
  const result = await api.amap.search(keyword, city);
  return result.list.map(row => normalizeSpot(row, 'amap'));
}

function hasCoordinates(spot) {
  return Number.isFinite(spot.latitude) && Number.isFinite(spot.longitude);
}

function dayLabel(day, index) {
  const date = /^(\d{4})-(\d{2})-(\d{2})/.exec(day.date || day.day_date || day.start_date || '');
  const label = '第' + (index + 1) + '天';
  return date ? label + ' · ' + Number(date[2]) + '月' + Number(date[3]) + '日' : label;
}

function alreadyJoined(day, spot) {
  return (day.items || []).some(item => {
    if (item.name !== spot.name) return false;
    const lat = coordinate(item.lat, 90);
    const lng = coordinate(item.lng, 180);
    return !hasCoordinates(spot) || lat === null || lng === null ||
      (Math.abs(lat - spot.latitude) < 0.0001 && Math.abs(lng - spot.longitude) < 0.0001);
  });
}

async function getTripChoices(spot) {
  try {
    if (!auth.getToken()) throw new Error('请登录后读取行程');
    const rows = await api.trips.list();
    const trips = await Promise.all(rows.map(async trip => {
      const days = await api.trips.days(trip.id);
      return {
        id: String(trip.id),
        name: trip.title || trip.name || '未命名行程',
        days: days.map((day, index) => ({
          id: String(day.id),
          label: dayLabel(day, index),
          joined: alreadyJoined(day, spot)
        }))
      };
    }));
    return { trips, offline: false };
  } catch (error) {
    if (spot.source !== 'local') throw error;
    return { trips: local.getTripChoices(spot.id), offline: true };
  }
}

async function joinTrip(spot, tripId, dayId, offline) {
  if (offline) return local.joinTrip(spot.id, tripId, dayId);

  // 提交前重读日程，避免页面过期或重试时重复写入。
  const days = await api.trips.days(tripId);
  const day = days.find(item => String(item.id) === dayId);
  if (!day) throw new Error('请选择有效的行程日期');
  if (alreadyJoined(day, spot)) return false;
  await api.trips.addItem(dayId, {
    name: spot.name,
    category: spot.category,
    note: spot.address,
    ...(hasCoordinates(spot) ? { lat: spot.latitude, lng: spot.longitude } : {})
  });
  return true;
}

module.exports = {
  onLoginReady, getFavorites, setFavorite, listSpots, getSpot, searchPlaces,
  hasCoordinates, getTripChoices, joinTrip, clearCache: local.clearCache
};
