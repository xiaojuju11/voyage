// 路线与地图 s07 —— Owner: ljy
// 真实路线：自动读取当前行程当天的全部站点，缺失坐标时自动通过高德地理编码补齐，再按驾车/步行请求真实路线。

const api = require('../../utils/api.js');
const { mapLimit } = require('../../utils/pool.js');
const { resolveCurrentTrip } = require('../../utils/trip.js');
const model = require('./model.js');
const THEME = require('../../utils/theme.js');

const API_MODE = { car: 'driving', walk: 'walking' };
const COVER_CHIP_STYLE = `background:${THEME.BG_SURFACE};border:1px solid ${THEME.BORDER_HAIRLINE};color:${THEME.BRAND};`;

Page({
  data: {
    mode: 'car',
    segs: model.MODES,
    from: '',
    to: '',
    active: { duration: '待获取', distance: '待获取' },
    paths: model.buildPaths(model.DEFAULT_ROUTE),
    note: '正在读取路线…',
    loading: false,
    mapReady: false,
    markers: [],
    polyline: [],
    mapCenter: { lat: 0, lng: 0 },
    mapScale: 14,
    stops: [],
    legs: [],
    legIndex: 0,
    coverChipStyle: COVER_CHIP_STYLE
  },

  onLoad(options) {
    const parsed = model.parseQuery(options);
    this.city = parsed.city;
    this.target = parsed.target;
    this.tripId = (options && options.tripId) || '';
    this.dayId = (options && options.dayId) || '';
    this.rawStops = [];
    this.realPaths = {}; // 各模式的真实结果缓存，避免重复请求
    this.amapReady = false;

    const hasCenter = !!(parsed.target.lat && parsed.target.lng);
    this.setData({
      from: parsed.from,
      to: parsed.to,
      paths: parsed.paths,
      active: parsed.paths[this.data.mode],
      mapCenter: hasCenter ? { lat: parsed.target.lat, lng: parsed.target.lng } : { lat: 0, lng: 0 }
    });
    wx.setNavigationBarTitle({ title: '路线查询' });

    this.initStopsAndMap();
  },

  async initStopsAndMap() {
    const [, conf] = await Promise.all([
      this.loadDayStops(),
      api.amap.config().catch(() => null)
    ]);
    await this.applyAmapConfig(conf);
  },

  // 加载当前天全部站点；未传 tripId/dayId 时自动解析当前行程第一天
  async loadDayStops() {
    try {
      let tid = this.tripId;
      if (!tid) {
        const resolved = await resolveCurrentTrip('', '');
        tid = resolved && resolved.tid ? String(resolved.tid) : '';
        this.tripId = tid;
      }
      if (!tid) return;

      const [trip, days] = await Promise.all([
        this.city ? Promise.resolve(null) : api.trips.get(tid).catch(() => null),
        api.trips.days(tid)
      ]);
      if (trip && trip.city && !this.city) this.city = trip.city;

      const dayList = Array.isArray(days) ? days : [];
      const day = (this.dayId && dayList.find(d => String(d.id) === String(this.dayId)))
        || dayList.find(d => (d.items || []).length >= 2)
        || dayList[0];
      if (!day) return;
      this.dayId = String(day.id);

      this.rawStops = (day.items || []).map(it => ({
        name: it.name,
        time: it.time || '',
        lat: Number(it.lat || 0),
        lng: Number(it.lng || 0)
      })).filter(s => s.name);

      this.applyStopsState();
    } catch (e) { /* 保留单段降级展示 */ }
  },

  applyStopsState() {
    const raw = this.rawStops || [];
    const stops = raw.filter(s => Number.isFinite(s.lat) && Number.isFinite(s.lng) && (s.lat !== 0 || s.lng !== 0));
    if (stops.length >= 2) {
      const legs = [{ key: 'all', label: '全程 (' + stops.length + '站)' }];
      for (let i = 0; i < stops.length - 1; i += 1) {
        legs.push({ key: String(i), label: (i + 1) + '→' + (i + 2) + ' ' + stops[i + 1].name, fromIdx: i, toIdx: i + 1 });
      }
      this.setData({
        stops,
        legs,
        legIndex: 0,
        from: stops[0].name,
        to: stops[stops.length - 1].name,
        markers: model.buildStopMarkers(stops),
        mapCenter: { lat: stops[0].lat, lng: stops[0].lng },
        mapScale: 12,
        mapReady: true
      });
      return;
    }

    if (raw.length >= 2) {
      this.setData({
        from: raw[0].name,
        to: raw[raw.length - 1].name
      });
    } else if (raw.length === 1) {
      this.setData({
        from: raw[0].name,
        to: ''
      });
    }
  },

  // 对尚未记录经纬度的站点尝试高德地理编码补齐
  async resolveMissingStopCoords() {
    if (!this.amapReady || !this.rawStops.length) return;
    let updated = false;
    await mapLimit(this.rawStops, 2, async (s) => {
      if (s.lat && s.lng) return;
      try {
        const res = await api.amap.geocode(s.name, this.city || '');
        const loc = res && res.location;
        if (loc && Number.isFinite(Number(loc.lat)) && Number.isFinite(Number(loc.lng))) {
          s.lat = Number(loc.lat);
          s.lng = Number(loc.lng);
          updated = true;
        }
      } catch (e) {}
    });
    if (updated) this.applyStopsState();
  },

  // ---------- 高德能力是否可用 ----------
  async applyAmapConfig(conf) {
    if (!conf) {
      this.amapReady = false;
      this.setData({ note: '后端未连接，暂无法加载实时路线' });
      return;
    }
    if (!conf.configured) {
      this.amapReady = false;
      this.setData({ note: '未配置地图服务，仅展示站点顺序' });
      return;
    }
    this.amapReady = true;
    await this.resolveMissingStopCoords();
    this.setData({ note: '高德实时路线' });
    this.loadDirection(this.data.mode);
  },

  // ---------- 真实路线 ----------
  async loadDirection(mode) {
    const request = {};
    this.directionRequest = request;
    const leg = this.data.legs[this.data.legIndex];
    const stops = this.data.stops || [];
    const key = mode + ':' + (leg ? leg.key : 'single');
    const activeStops = leg && leg.key !== 'all' ? [stops[leg.fromIdx], stops[leg.toIdx]] : stops;
    const multi = activeStops.length >= 2;
    if (!this.amapReady) return;
    if (!multi && (!this.data.from || !this.data.to)) {
      this.setData({ loading: false, note: '当天安排不足 2 个可用地点，暂无法规划路线' });
      return;
    }

    this.setData({ loading: true, routeFailed: false, note: '正在计算路线', active: model.buildPaths()[mode], polyline: [] });
    try {
      let parsed = this.realPaths[key];
      if (!parsed) {
        const points = multi ? activeStops : await this.resolveEndpoints().then(ends => {
          this.endpoints = ends;
          return [ends.from, ends.to];
        });
        const segments = await mapLimit(points.slice(1), 2, async (to, i) => {
          if (request !== this.directionRequest) throw new Error('路线已切换');
          const result = await api.amap.direction(model.formatCoord(points[i]), model.formatCoord(to), API_MODE[mode]);
          const segment = model.parseDirection(result);
          if (!segment.points.length) throw new Error('未取得路线');
          return segment;
        });
        parsed = {
          duration: model.formatDuration(segments.reduce((n, item) => n + item.durationSec, 0)),
          distance: model.formatDistance(segments.reduce((n, item) => n + item.distanceMeters, 0)),
          points: segments.reduce((out, item) => out.concat(item.points), [])
        };
        this.realPaths[key] = parsed;
      }
      if (request !== this.directionRequest) return;
      if (multi) this.applyMultiReal(mode, parsed, activeStops);
      else this.applyReal(mode, parsed);
    } catch {
      if (request !== this.directionRequest) return;
      const note = mode === 'walk' ? '步行路线暂不可用，可切换驾车查看' : '暂时无法计算路线，请重试';
      this.setData({ loading: false, note, routeFailed: true });
    }
  },

  retryRoute() {
    this.loadDirection(this.data.mode);
  },

  onUnload() {
    this.directionRequest = null;
    this.amapReady = false;
  },

  applyMultiReal(mode, parsed, activeStops) {
    const paths = model.withDirection(this.data.paths, mode, parsed);
    const avgLat = activeStops.reduce((s, p) => s + p.lat, 0) / activeStops.length;
    const avgLng = activeStops.reduce((s, p) => s + p.lng, 0) / activeStops.length;
    const polyline = parsed.points && parsed.points.length
      ? [{ points: parsed.points, color: THEME.BRAND, width: 6, arrowLine: true }]
      : [];
    this.setData({
      from: activeStops[0].name,
      to: activeStops[activeStops.length - 1].name,
      paths,
      active: paths[this.data.mode] || paths[mode],
      markers: model.buildStopMarkers(activeStops),
      polyline,
      mapCenter: { lat: avgLat, lng: avgLng },
      mapScale: activeStops.length > 2 ? 12 : 13,
      mapReady: true,
      loading: false,
      note: this.rawStops && this.rawStops.length > this.data.stops.length && this.data.stops.length >= 2
        ? '仅计算已定位的站点，另有 ' + (this.rawStops.length - this.data.stops.length) + ' 站缺少坐标' : '高德实时路线'
    });
  },

  onLeg(e) {
    const idx = Number(e.currentTarget.dataset.index);
    if (idx === this.data.legIndex) return;
    const patch = { legIndex: idx, polyline: [], paths: model.buildPaths(), active: model.buildPaths()[this.data.mode] };
    const stops = this.data.stops || [];
    const leg = this.data.legs[idx];
    if (stops.length >= 2 && leg) {
      const sub = leg.key === 'all' ? stops : [stops[leg.fromIdx], stops[leg.toIdx]];
      patch.from = sub[0].name;
      patch.to = sub[sub.length - 1].name;
      patch.markers = model.buildStopMarkers(sub);
      patch.mapCenter = { lat: sub[0].lat, lng: sub[0].lng };
    }
    this.setData(patch);
    if (this.amapReady) this.loadDirection(this.data.mode);
  },

  // 起终点坐标：终点优先用行程带过来的 lat/lng，起点用地理编码
  resolveEndpoints() {
    if (this.endpoints) return Promise.resolve(this.endpoints);

    const target = this.target || {};
    const toPromise =
      target.lat && target.lng
        ? Promise.resolve({ lat: target.lat, lng: target.lng })
        : api.amap
            .geocode(this.data.to, this.city)
            .then((res) => (res && res.location) || null)
            .catch(() => null);

    const fromPromise = api.amap
      .geocode(this.data.from, this.city)
      .then((res) => (res && res.location) || null)
      .catch(() => null);

    return Promise.all([fromPromise, toPromise]).then((list) => {
      const from = list[0];
      const to = list[1];
      if (!from || !to) throw new Error('地址未解析出坐标');
      return { from, to };
    });
  },

  // 把真实结果套到当前模式（分段控件、地图折线、标记一起更新）
  applyReal(mode, parsed) {
    const paths = model.withDirection(this.data.paths, mode, parsed);
    const ends = this.endpoints;
    const hasEnds = !!(ends && ends.from && ends.to);

    const markers = hasEnds
      ? model.buildMarkers(ends.from, ends.to, this.data.from, this.data.to)
      : this.data.markers;
    const center = hasEnds
      ? { lat: (ends.from.lat + ends.to.lat) / 2, lng: (ends.from.lng + ends.to.lng) / 2 }
      : this.data.mapCenter;
    const polyline = parsed.points && parsed.points.length
      ? [{ points: parsed.points, color: THEME.BRAND, width: 6, arrowLine: true }]
      : [];

    this.setData({
      paths,
      active: paths[this.data.mode] || paths[mode],
      markers,
      polyline,
      mapCenter: center,
      mapReady: hasEnds,
      loading: false,
      note: '高德实时路线'
    });
  },

  onMode(e) {
    const key = e.currentTarget.dataset.key;
    if (key === this.data.mode) return;
    this.setData({ mode: key, active: this.data.paths[key] });
    if (this.amapReady) this.loadDirection(key);
  },

  // 唤起微信内置地图；多点模式下支持选择导航到哪一站
  openNavigation() {
    const stops = this.data.stops || [];
    const leg = this.data.legs[this.data.legIndex];
    if (stops.length >= 2 && (!leg || leg.key === 'all')) {
      const showStops = (offset) => {
        const more = stops.length - offset > 6;
        const count = more ? 5 : 6;
        wx.showActionSheet({
          itemList: stops.slice(offset, offset + count).map((s, i) => (offset + i + 1) + '. ' + s.name).concat(more ? ['更多站点'] : []),
          success: (res) => {
            if (more && res.tapIndex === count) return showStops(offset + count);
            const picked = stops[offset + res.tapIndex];
            if (!picked) return;
            wx.openLocation({
              latitude: picked.lat,
              longitude: picked.lng,
              name: picked.name,
              address: this.city || picked.name,
              scale: 18,
              fail: () => wx.showToast({ title: '未获取到地图权限，请在真机预览', icon: 'none' })
            });
          }
        });
      };
      showStops(0);
      return;
    }

    const pickedEnd = leg && stops[leg.toIdx];
    const ends = this.endpoints;
    const latitude = (pickedEnd && pickedEnd.lat) || (ends && ends.to && ends.to.lat) || Number(this.target.lat) || 0;
    const longitude = (pickedEnd && pickedEnd.lng) || (ends && ends.to && ends.to.lng) || Number(this.target.lng) || 0;
    if (!latitude || !longitude) {
      wx.showToast({ title: '当前地点暂无坐标，请先在日程中补充地点位置', icon: 'none' });
      return;
    }

    const name = (pickedEnd && pickedEnd.name) || this.target.name || this.data.to;
    wx.openLocation({
      latitude,
      longitude,
      name,
      address: this.target.address || this.city || name,
      scale: 18,
      fail: () => {
        wx.showToast({ title: '未获取到地图权限，请在真机预览', icon: 'none' });
      }
    });
  }
});
