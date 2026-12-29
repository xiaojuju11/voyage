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

// 城市中心坐标（GCJ-02 附近，仅作地图兜底定位用）：行程安排没有精确坐标时，至少能定位到所在城市
const CITY_CENTERS = {
  北京: [39.9042, 116.4074], 上海: [31.2304, 121.4737], 广州: [23.1291, 113.2644], 深圳: [22.5431, 114.0579],
  杭州: [30.2741, 120.1551], 成都: [30.5728, 104.0668], 重庆: [29.5630, 106.5516], 西安: [34.3416, 108.9398],
  武汉: [30.5928, 114.3055], 南京: [32.0603, 118.7969], 苏州: [31.2990, 120.5853], 长沙: [28.2282, 112.9388],
  厦门: [24.4798, 118.0894], 昆明: [24.8801, 102.8329], 青岛: [36.0671, 120.3826], 天津: [39.3434, 117.3616],
  郑州: [34.7466, 113.6254], 济南: [36.6512, 117.1201], 哈尔滨: [45.8038, 126.5349], 沈阳: [41.8057, 123.4315],
  长春: [43.8171, 125.3235], 大连: [38.9140, 121.6147], 石家庄: [38.0428, 114.5149], 太原: [37.8706, 112.5489],
  呼和浩特: [40.8424, 111.7490], 兰州: [36.0611, 103.8343], 西宁: [36.6171, 101.7782], 银川: [38.4872, 106.2309],
  乌鲁木齐: [43.8256, 87.6168], 拉萨: [29.6520, 91.1721], 南宁: [22.8170, 108.3665], 海口: [20.0440, 110.1999],
  贵阳: [26.6470, 106.6302], 南昌: [28.6820, 115.8579], 合肥: [31.8206, 117.2272], 福州: [26.0745, 119.2965],
  泉州: [24.8741, 118.6757], 三亚: [18.2528, 109.5119], 桂林: [25.2736, 110.2900], 丽江: [26.8550, 100.2278],
  大理: [25.6065, 100.2676], 黄山: [29.7147, 118.3375], 张家界: [29.1171, 110.4792],
  洛阳: [34.6197, 112.4540], 威海: [37.5130, 122.1204], 烟台: [37.4638, 121.4479], 扬州: [32.3942, 119.4129],
  无锡: [31.4912, 120.3119], 宁波: [29.8683, 121.5440], 温州: [28.0010, 120.6994], 珠海: [22.2710, 113.5767],
  敦煌: [40.1421, 94.6640], 香港: [22.3193, 114.1694], 澳门: [22.1987, 113.5439], 台北: [25.0330, 121.5654],
  京都: [35.0116, 135.7681], 东京: [35.6762, 139.6503], 大阪: [34.6937, 135.5023], 首尔: [37.5665, 126.9780],
  曼谷: [13.7563, 100.5018], 新加坡: [1.3521, 103.8198], 巴黎: [48.8566, 2.3522], 伦敦: [51.5074, -0.1278]
};

// 常见景点/地标坐标（近似，用于安排点无精确坐标时补全，让详情页地图能打在正确位置）
const LANDMARKS = {
  北京: {
    故宫博物院: [39.9163, 116.3972], 故宫: [39.9163, 116.3972], 天安门广场: [39.9055, 116.3976], 天安门: [39.9055, 116.3976],
    八达岭长城: [40.3597, 116.0200], 颐和园: [39.9999, 116.2755], 景山公园: [39.9254, 116.3968], 王府井大街: [39.9097, 116.4109],
    什刹海: [39.9394, 116.3860], 南锣鼓巷: [39.9366, 116.4032], 雍和宫: [39.9475, 116.4170], 五道营胡同: [39.9470, 116.4105],
    簋街: [39.9410, 116.4240], 圆明园遗址: [40.0080, 116.2980], 圆明园: [40.0080, 116.2980], 天坛公园: [39.8822, 116.4066],
    天坛: [39.8822, 116.4066], 前门大栅栏片区: [39.8950, 116.3960], 前门大栅栏: [39.8950, 116.3960],
    三里屯工体片区: [39.9330, 116.4550], 姚记炒肝鼓楼店: [39.9400, 116.3930]
  },
  上海: {
    外滩: [31.2400, 121.4900], 武康路历史文化街区: [31.2085, 121.4385], 武康路: [31.2085, 121.4385],
    东方明珠: [31.2397, 121.4998], 田子坊: [31.2095, 121.4683], 南京路步行街: [31.2350, 121.4750], 豫园: [31.2272, 121.4920],
    陆家嘴三件套: [31.2397, 121.5000], 陆家嘴: [31.2397, 121.5000], 静安寺: [31.2235, 121.4453], 张园: [31.2260, 121.4530],
    人民广场南京东路: [31.2304, 121.4737], 人民广场: [31.2304, 121.4737], 安福路小馆: [31.2135, 121.4430], 安福路: [31.2135, 121.4430],
    滨江大道: [31.2410, 121.5010], 正大广场: [31.2360, 121.4990], 浦江游览轮渡: [31.2390, 121.4950], 船厂1862: [31.2440, 121.5180]
  },
  杭州: {
    西湖风景名胜区: [30.2470, 120.1050], 西湖: [30.2470, 120.1050], 灵隐寺: [30.2408, 120.1025], 雷峰塔: [30.2317, 120.1487],
    河坊街: [30.2410, 120.1710], 西湖湖滨: [30.2550, 120.1660], 武林门凤起路: [30.2740, 120.1700], 武林门: [30.2740, 120.1700]
  },
  成都: {
    宽窄巷子: [30.6636, 104.0795], 大熊猫繁育研究基地: [30.7383, 104.1385], 锦里古街: [30.6550, 104.0479],
    杜甫草堂: [30.6600, 104.0279], 春熙路太古里: [30.6540, 104.0810], 春熙路: [30.6540, 104.0810],
    宽窄巷子周边: [30.6636, 104.0795], 赖汤圆总店: [30.6570, 104.0730]
  },
  贵阳: {
    青岩古镇: [26.3316, 106.6869], 甲秀楼: [26.5725, 106.7176], 黔灵山公园: [26.5982, 106.6934], 贵阳北站: [26.6197, 106.6736],
    花溪公园: [26.4055, 106.6703], 花溪夜郎谷: [26.3917, 106.6303], 民生路美食街: [26.5824, 106.7168], 文昌阁: [26.5797, 106.7219],
    贵州省博物馆: [26.6458, 106.6331], 贵阳钟书阁: [26.6476, 106.6256]
  },
  西安: {
    大雁塔: [34.2189, 108.9639], 回民街: [34.2650, 108.9390], 秦始皇兵马俑博物馆: [34.3841, 109.2785], 兵马俑: [34.3841, 109.2785],
    大唐不夜城: [34.2140, 108.9650], 钟楼回民街: [34.2630, 108.9400], 钟楼: [34.2610, 108.9420], 大雁塔曲江: [34.2160, 108.9700]
  },
  厦门: {
    鼓浪屿: [24.4470, 118.0670], 曾厝垵: [24.4300, 118.1300], 厦门大学: [24.4380, 118.0960], 环岛路: [24.4380, 118.1350],
    中山路轮渡: [24.4540, 118.0740], 中山路: [24.4540, 118.0740]
  },
  重庆: {
    解放碑洪崖洞: [29.5630, 106.5780], 解放碑: [29.5570, 106.5770], 洪崖洞: [29.5640, 106.5790], 南滨路: [29.5520, 106.5860]
  },
  长沙: { 五一广场: [28.1950, 112.9770], 岳麓山大学城: [28.1800, 112.9350], 岳麓山: [28.1830, 112.9370] },
  昆明: { 翠湖文林街: [25.0490, 102.7060], 翠湖: [25.0490, 102.7060], 南屏街: [25.0380, 102.7120] },
  广州: { 北京路上下九: [23.1180, 113.2600], 北京路: [23.1250, 113.2690], 上下九: [23.1180, 113.2450], 珠江新城: [23.1190, 113.3210] }
};

function normalizeCity(city) {
  return String(city || '').trim().replace(/(特别行政区|自治区|自治州|地区|盟|市)$/, '');
}

// 城市中心（带城市名），查不到返回 null
function cityCenter(city) {
  const key = normalizeCity(city);
  if (!key) return null;
  const hit = CITY_CENTERS[key];
  return hit ? { lat: hit[0], lng: hit[1], city: key } : null;
}

// 按地点名查常见地标坐标：先查所在城市，再全局唯一匹配
function lookupLandmark(name, city) {
  const key = String(name || '').trim();
  if (!key) return null;
  const cityKey = normalizeCity(city);
  if (cityKey && LANDMARKS[cityKey] && LANDMARKS[cityKey][key]) {
    const p = LANDMARKS[cityKey][key];
    return { lat: p[0], lng: p[1], city: cityKey };
  }
  for (const c of Object.keys(LANDMARKS)) {
    if (LANDMARKS[c][key]) {
      const p = LANDMARKS[c][key];
      return { lat: p[0], lng: p[1], city: c };
    }
  }
  return null;
}

// 地图定位解析：精确坐标 → 常见地标 → 城市中心兜底
// 返回 { lat, lng, precise, city }；一点线索都没有返回 null
function resolveMapPoint(input) {
  const data = input || {};
  if (isValidPoint({ lat: data.lat, lng: data.lng })) {
    return { lat: Number(data.lat), lng: Number(data.lng), precise: true, city: normalizeCity(data.city) };
  }
  const landmark = lookupLandmark(data.name, data.city);
  if (landmark) return { lat: landmark.lat, lng: landmark.lng, precise: true, city: landmark.city };
  const direct = cityCenter(data.city);
  if (direct) return { lat: direct.lat, lng: direct.lng, precise: false, city: direct.city };
  // 地点名里带城市名（如「北京自由探索」）时也尽量定位到城市
  const text = String(data.name || '');
  if (text) {
    for (const c of Object.keys(CITY_CENTERS)) {
      if (text.includes(c)) {
        const p = CITY_CENTERS[c];
        return { lat: p[0], lng: p[1], precise: false, city: normalizeCity(c) };
      }
    }
  }
  return null;
}

module.exports = {
  EARTH_RADIUS_M,
  ARRIVE_RADIUS_M,
  CITY_CENTERS,
  LANDMARKS,
  isValidPoint,
  haversineMeters,
  formatMeters,
  isArrived,
  normalizeCity,
  cityCenter,
  lookupLandmark,
  resolveMapPoint
};
