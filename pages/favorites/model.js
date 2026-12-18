const api = require('../../utils/api');
const auth = require('../../utils/auth');
const { invalidateTripCaches, TRIPS_CACHE_KEY } = require('../../utils/trip');
const { todayStr } = require('../../utils/date');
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

// 列表进入详情时保留搜索结果，避免二次请求丢失评分、图片和坐标。
let selectedSpot;
function rememberSpot(spot) { selectedSpot = spot; }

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
    displayAddress: city && row.address && !String(row.address).startsWith(city)
      ? city + ' · ' + row.address : row.address || city,
    category: row.category || row.spot_category || '地点',
    description: row.description || row.address || row.note || '',
    openingHours: row.hours || '',
    ticketPrice: row.ticket || '',
    rating: Number(row.rating) > 0 && Number(row.rating) <= 5 ? Number(row.rating).toFixed(1) : '',
    ratingLabel: source === 'amap' ? '高德评分' : '本地参考',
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
    const rows = [];
    for (;;) {
      const page = await api.spots.favorites({ limit: 100, offset: rows.length });
      const batch = pickList(page);
      if (page && page.hasMore && (!batch.length || page.offset !== rows.length)) {
        throw new Error('收藏分页异常');
      }
      rows.push(...batch);
      if (!page || !page.hasMore) break;
    }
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
  const payload = spot.source === 'amap' || spot.source === 'guide' || !spot.spotId
    ? {
        name: spot.name,
        city: spot.city || '',
        category: spot.category || '景点',
        address: spot.address || '',
        hours: spot.openingHours || '',
        ticket: spot.ticketPrice || '',
        rating: spot.rating || ''
      }
    : { spot_id: spot.spotId };
  const saved = await api.spots.addFavorite(payload);
  return saved ? String(saved.favorite_id ?? saved.id ?? '') : '';
}

async function listSpots(keyword = '') {
  try {
    await ensureToken();
    const rows = pickList(await api.spots.list({ limit: 40, q: keyword, scenic: keyword ? '1' : undefined }));
    const spots = rows.map(row => normalizeSpot(row, row.source || 'spots'));
    if (!keyword) local.writeSpotsCache(spots);
    return { spots, offline: false };
  } catch (error) {
    const spots = local.readSpotsCache().filter(s => !keyword ||
      [s.name, s.city, s.category].some(value => (value || '').includes(keyword)));
    return { spots, offline: true };
  }
}

async function getSpot({ id, name, source }) {
  const selected = selectedSpot && selectedSpot.id === id && selectedSpot.source === source ? selectedSpot : null;
  if (source === 'guide') {
    if (selected) return selected;
    return (await listSpots(name)).spots.find(s => s.id === id) || null;
  }
  if (source === 'amap') {
    const row = await api.amap.detail(id).catch(err => {
      if (selected) return null;
      throw err;
    });
    if (!row) return selected;
    const result = normalizeSpot(row, 'amap');
    if (selected) {
      for (const key of ['rating','openingHours','image','city','address','phone']) {
        if (selected[key] && (!result[key] || key === 'rating')) result[key] = selected[key];
      }
      if (!hasCoordinates(result) && hasCoordinates(selected)) {
        result.latitude = selected.latitude;
        result.longitude = selected.longitude;
      }
    }
    return result;
  }
  const cached = selected || local.getSpot(id, name);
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

async function discover(keyword, useMap) {
  const query = keyword.trim().replace(/市$/, '') || keyword.trim();
  const localRequest = listSpots(query);
  let live = [], failed = false;
  if (useMap) {
    try {
      const result = await api.amap.scenic(keyword.trim());
      live = result.list.map(row => normalizeSpot(row, 'amap'));
    } catch (_) { failed = true; }
  }
  const cached = await localRequest;
  const seen = new Set();
  const spots = (live.length ? live : cached.spots).filter(spot => {
    const key = spot.id || spot.city + ':' + spot.name;
    if (seen.has(key) || spot.category === '交通') return false;
    seen.add(key);
    return true;
  });
  return { spots, offline: !live.length && cached.offline,
    notice: live.length ? '高德地图' : (failed ? '在线搜索暂不可用，已切换到地点库' : '本地地点库') };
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

// 先读行程列表，只请求所选行程的日期。是否已加入随景点变化，不能跨景点缓存。
async function getTripChoices() {
  if (!(await ensureToken())) throw new Error('请登录后读取行程');
  const rows = await api.trips.list();
  try { wx.setStorageSync(TRIPS_CACHE_KEY, rows); } catch (_) {}
  const today = todayStr();
  return {
    trips: rows.map(t => ({
      id: String(t.id),
      name: t.title || t.name || '未命名行程',
      city: t.city || '',
      start_date: t.start_date,
      end_date: t.end_date,
      past: t.end_date ? t.end_date < today : t.status === 'past'
    }))
  };
}

async function getDayChoices(tripId, spot) {
  const days = await api.trips.days(tripId);
  return days.map((day, index) => ({
    id: String(day.id), date: day.date,
    label: dayLabel(day, index), joined: alreadyJoined(day, spot)
  }));
}

async function joinTrip(spot, tripId, dayId, offline) {
  if (offline) throw new Error('后端未连接，暂无法写入行程');

  const days = await api.trips.days(tripId, { noCache: true });
  const day = days.find(item => String(item.id) === dayId);
  if (!day) throw new Error('请选择有效的行程日期');
  if (alreadyJoined(day, spot)) return false;
  const result = await api.trips.addItem(dayId, {
    from_discovery: true,
    name: spot.name,
    category: spot.category,
    note: spot.address,
    ...(hasCoordinates(spot) ? { lat: spot.latitude, lng: spot.longitude } : {})
  });
  invalidateTripCaches(tripId);
  return !(result && result.alreadyJoined);
}

module.exports = {
  getFavorites, setFavorite, listSpots, getSpot, searchPlaces, discover, rememberSpot,
  hasCoordinates, getTripChoices, getDayChoices, joinTrip, clearCache: local.clearCache
};
