const DEFAULT_COVER = '/images/story/hero-river.jpg';

// 仅在后端未返回真实景点封面（raw.cover 为空）时兜底：
// 绝不把其他城市哈希到成都茶馆/贵阳甲秀楼等错误地标图，其余城市统一使用中性山水风景图。
function coverForCity(city) {
  const c = String(city || '').trim();
  if (!c) return DEFAULT_COVER;
  if (/成都/.test(c)) return '/images/story/chengdu-teahouse.jpg';
  if (/贵阳/.test(c)) return '/images/trips/img/hero_city.jpg';
  return DEFAULT_COVER;
}

module.exports = { coverForCity, DEFAULT_COVER };
