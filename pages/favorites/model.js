const api = require('../../utils/api');
const auth = require('../../utils/auth');
const { invalidateTripCaches } = require('../../utils/trip');
const { mapLimit } = require('../../utils/pool');
const local = require('./local');

const pickList = res => (Array.isArray(res) ? res : (res && res.list) || []);

async function ensureToken() {
  if (auth.getToken()) return true;
  try {
    await auth.login();
    return !!auth.getToken();
  } catch (e) {
    return false;
  }
}

function coordinate(value, max) {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const number = Number(value);
  return String(value).trim() && Number.isFinite(number) && Math.abs(number) <= max ? number : null;
}

const LOCAL_PHOTOS = {
  青岩古镇: '/images/trips/img/thumb_qingyan.jpg',
  甲秀楼: '/images/trips/img/thumb_jiaxiu.jpg',
  黔灵山公园: '/images/trips/img/thumb_qianling.jpg'
};

function normalizeSpot(row, source) {
  const location = row.location || {};
  const name = row.name || row.spot_name || '未命名地点';
  const city = row.spot_city || row.city || '';
  const photo = Array.isArray(row.photos) ? row.photos[0] : null;
  const photoUrl = typeof photo === 'string' ? photo : photo && photo.url;
  return {
    id: row.id == null ? '' : String(row.id),
    spotId: row.id,
    source,
    name,
    city,
    address: row.address || '',
    category: row.category || row.spot_category || '地点',
    description: row.description || row.address || row.note || '',
    openingHours: row.hours || '',
    ticketPrice: row.ticket || '',
    rating: row.rating == null || row.rating === '' ? '' : String(row.rating),
    phone: row.tel || row.phone || '',
    image: row.cover || row.image || photoUrl || (/^贵阳市?$/.test(city) && LOCAL_PHOTOS[name]) || '',
    latitude: coordinate(location.lat ?? row.lat ?? row.latitude, 90),
    longitude: coordinate(location.lng ?? row.lng ?? row.longitude, 180)
  };
}

async function getFavorites(offlineOnly = false) {
  if (offlineOnly || !(await ensureToken())) {
    return { spots: local.readFavoritesCache(), offline: true };
  }
  try {
    const rows = pickList(await api.spots.favorites({ limit: 100 }));
    const spots = rows.map(row => ({
      ...normalizeSpot({ ...row, id: row.spot_id }, 'spots'),
      favoriteId: String(row.favorite_id ?? row.id)
    }));
    local.writeFavoritesCache(spots);
    return { spots, offline: false };
  } catch (error) {
    return { spots: local.readFavoritesCache(), offline: true };
  }
}

async function setFavorite(spot, favorite, favoriteId) {
  if (!favorite) {
    await api.spots.removeFavorite(favoriteId);
    return '';
  }
  const payload = spot.source === 'amap' || !spot.spotId
    ? {
        name: spot.name,
        city: spot.city || '',
        category: spot.category || '景点',
        address: spot.address || '',
        openingHours: spot.openingHours || '',
        ticketPrice: spot.ticketPrice || '',
        rating: spot.rating || ''
      }
    : { spot_id: spot.spotId };
  const saved = await api.spots.addFavorite(payload);
  return saved ? String(saved.favorite_id ?? saved.id ?? '') : '';
}

async function listSpots(keyword = '') {
  try {
    await ensureToken();
    const rows = pickList(await api.spots.list({ limit: 40, q: keyword }));
    const spots = rows.map(row => normalizeSpot(row, 'spots'));
    if (!keyword) local.writeSpotsCache(spots);
    return { spots, offline: false };
  } catch (error) {
    const spots = local.readSpotsCache().filter(s => !keyword ||
      [s.name, s.city, s.category].some(value => (value || '').includes(keyword)));
    return { spots, offline: true };
  }
}

async function getSpot({ id, name, source }) {
  if (source === 'amap') {
    const row = await api.amap.detail(id);
    return row ? normalizeSpot(row, 'amap') : null;
  }
  const cached = local.getSpot(id, name);
  try {
    await ensureToken();
    let spotId = id;
    if (!spotId) {
      const matches = pickList(await api.spots.list({ q: name, limit: 5 }));
      const match = matches.find(row => row.name === name);
      if (!match) {
        // 若地点库里没有该条目但高德可用，尝试实时搜一条详情展示
        if (name) {
          try {
            const amapRes = await api.amap.search(name, '', 1);
            const first = amapRes && amapRes.list && amapRes.list[0];
            if (first) return normalizeSpot(first, 'amap');
          } catch (e) {}
        }
        return cached;
      }
      spotId = match.id;
    }
    const row = await api.spots.get(spotId);
    return row ? normalizeSpot(row, 'spots') : cached;
  } catch (error) {
    if (cached) return cached;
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
    if (!(await ensureToken())) throw new Error('请登录后读取行程');
    const rows = await api.trips.list();
    const trips = await mapLimit(rows, 3, async trip => {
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
    });
    local.writeTripsCache(trips);
    return { trips, offline: false };
  } catch (error) {
    const cached = local.readTripsCache();
    if (cached.length) return { trips: cached, offline: true };
    throw error;
  }
}

async function joinTrip(spot, tripId, dayId, offline) {
  if (offline) throw new Error('后端未连接，暂无法写入行程');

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
  invalidateTripCaches(tripId);
  return true;
}

module.exports = {
  getFavorites, setFavorite, listSpots, getSpot, searchPlaces,
  hasCoordinates, getTripChoices, joinTrip, clearCache: local.clearCache
};
