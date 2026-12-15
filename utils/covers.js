const COVER_POOL = [
  '/images/story/hero-river.jpg',
  '/images/story/picnic.jpg',
  '/images/story/chengdu-teahouse.jpg',
  '/images/trips/img/hero_city.jpg',
  '/images/trips/img/hero_chengdu.jpg'
];
const DEFAULT_COVER = '/images/story/hero-river.jpg';

function coverForCity(city) {
  if (!city) return DEFAULT_COVER;
  if (/成都/.test(city)) return '/images/story/chengdu-teahouse.jpg';
  if (/贵阳/.test(city)) return '/images/trips/img/hero_city.jpg';
  let hash = 0;
  for (let i = 0; i < city.length; i += 1) hash = (hash * 31 + city.charCodeAt(i)) >>> 0;
  return COVER_POOL[hash % COVER_POOL.length];
}

module.exports = { coverForCity, DEFAULT_COVER };
