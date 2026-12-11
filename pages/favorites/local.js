// 仅缓存从服务端拉取过的真实地点、收藏与行程数据，不再预置任何写死地点或假行程。
const CACHE_PREFIX = 'voyage.csh.cache.';
const FAV_CACHE_KEY = CACHE_PREFIX + 'favorites';
const SPOTS_CACHE_KEY = CACHE_PREFIX + 'spots';
const TRIPS_CACHE_KEY = CACHE_PREFIX + 'trips';

function readArray(key) {
  try {
    const val = wx.getStorageSync(key);
    return Array.isArray(val) ? val : [];
  } catch (e) {
    return [];
  }
}

function writeArray(key, list) {
  const data = Array.isArray(list) ? list : [];
  try {
    if (typeof wx.setStorage === 'function') wx.setStorage({ key, data });
    else wx.setStorageSync(key, data);
  } catch (e) {}
}

function readFavoritesCache() {
  return readArray(FAV_CACHE_KEY);
}

function writeFavoritesCache(list) {
  writeArray(FAV_CACHE_KEY, list);
}

function readSpotsCache() {
  return readArray(SPOTS_CACHE_KEY);
}

function writeSpotsCache(list) {
  writeArray(SPOTS_CACHE_KEY, list);
}

function readTripsCache() {
  return readArray(TRIPS_CACHE_KEY);
}

function writeTripsCache(list) {
  writeArray(TRIPS_CACHE_KEY, list);
}

function getSpot(id, name) {
  const all = readSpotsCache().concat(readFavoritesCache());
  return all.find(s => (id && String(s.id) === String(id)) || (name && s.name === name)) || null;
}

function clearCache() {
  const keys = wx.getStorageInfoSync().keys || [];
  keys.filter(key => key.indexOf(CACHE_PREFIX) === 0).forEach(key => wx.removeStorageSync(key));
}

module.exports = {
  readFavoritesCache,
  writeFavoritesCache,
  readSpotsCache,
  writeSpotsCache,
  readTripsCache,
  writeTripsCache,
  getSpot,
  clearCache
};
