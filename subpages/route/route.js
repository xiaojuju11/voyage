// 路线与地图 s07 —— 支持「全程彩色串联总览」与单天路线切换
// 真实路线：按天分配高对比度显著颜色，先渲染彩色虚线串联全部站点，再异步升级为高德真实道路轨迹。

const api = require('../../utils/api.js');
const geo = require('../../utils/geo.js');
const { mapLimit } = require('../../utils/pool.js');
const { resolveCurrentTrip } = require('../../utils/trip.js');
const model = require('./model.js');
const THEME = require('../../utils/theme.js');

const API_MODE = { car: 'driving', walk: 'walking', bike: 'riding' };
const COVER_CHIP_STYLE = `background:${THEME.BG_SURFACE};border:1px solid ${THEME.BORDER_HAIRLINE};color:${THEME.INK_PRIMARY};`;

function sumStats(list) {
  let durationSec = 0;
  let distanceMeters = 0;
  let hasAny = false;
  (list || []).forEach((s) => {
    if (!s) return;
    if (s.durationSec || s.distanceMeters) hasAny = true;
    durationSec += Number(s.durationSec || 0);
    distanceMeters += Number(s.distanceMeters || 0);
  });
  return hasAny ? {
    durationSec,
    distanceMeters,
    duration: model.formatDuration(durationSec),
    distance: model.formatDistance(distanceMeters)
  } : { durationSec: 0, distanceMeters: 0, duration: '待获取', distance: '待获取' };
}

Page({
  data: {
    mode: 'car',
    segs: model.MODES,
    tripTitle: '',
    dayScope: 'all', // 'all' = 全程总览；否则为具体 day.id 字符串
    dayTabs: [],
    from: '',
    to: '',
    active: { duration: '待获取', distance: '待获取' },
    paths: model.buildPaths(model.DEFAULT_ROUTE),
    note: '正在读取路线…',
    loading: false,
    routeFailed: false,
    mapReady: false,
    markers: [],
    includePoints: [],
    polyline: [],
    mapCenter: { lat: 0, lng: 0 },
    mapScale: 13,
    stops: [],
    legs: [],
    legIndex: 0,
    legendDays: [],
    activeMarkerId: 0,
    totalLocated: 0,
    totalStops: 0,
    locReady: false,
    nextStep: null,
    arrivalTip: '',
    checkedCount: 0,
    coverChipStyle: COVER_CHIP_STYLE
  },

  onLoad(options) {
    const parsed = model.parseQuery(options);
    this.city = parsed.city;
    this.target = parsed.target;
    this.tripId = (options && options.tripId) || '';
    this.initialDayId = (options && options.dayId) ? String(options.dayId) : '';
    this.initialScope = (options && options.scope) || '';
    this.allDays = [];
    this.roadCache = {}; // key: `${mode}:${dayId}:${segIdx}` -> { durationSec, distanceMeters, points }
    this.amapReady = false;
    this.endpoints = null;
    this.currentLoc = null;
    this.locWatch = false;

    const hasCenter = !!(parsed.target.lat && parsed.target.lng);
    this.setData({
      from: parsed.from,
      to: parsed.to,
      paths: parsed.paths,
      active: parsed.paths[this.data.mode],
      mapCenter: hasCenter ? { lat: parsed.target.lat, lng: parsed.target.lng } : { lat: 0, lng: 0 }
    });
    wx.setNavigationBarTitle({ title: '路线总览' });

    this.initStopsAndMap();
    this.initLocation();
  },

  onUnload() {
    this.directionRequest = null;
    this.amapReady = false;
    this.stopLocationWatch();
  },

  // ---------- 实时定位（gcj02）：拒绝授权或模拟器无定位时静默降级 ----------
  initLocation() {
    if (typeof wx === 'undefined' || typeof wx.getLocation !== 'function') return;
    wx.getLocation({
      type: 'gcj02',
      isHighAccuracy: true,
      success: res => this.applyLocation(res),
      fail: () => this.setData({ locReady: false })
    });
    this.startLocationWatch();
  },

  startLocationWatch() {
    if (this.locWatch || typeof wx === 'undefined' || typeof wx.startLocationUpdate !== 'function') return;
    try {
      wx.startLocationUpdate({
        success: () => {
          this.locWatch = true;
          if (typeof wx.onLocationChange === 'function') {
            this.locationHandler = res => this.applyLocation(res);
            wx.onLocationChange(this.locationHandler);
          }
        },
        fail: () => { this.locWatch = false; }
      });
    } catch (e) {
      this.locWatch = false;
    }
  },

  stopLocationWatch() {
    try {
      if (this.locationHandler && typeof wx.offLocationChange === 'function') {
        wx.offLocationChange(this.locationHandler);
      }
      if (this.locWatch && typeof wx.stopLocationUpdate === 'function') wx.stopLocationUpdate();
    } catch (e) {}
    this.locationHandler = null;
    this.locWatch = false;
  },

  applyLocation(res) {
    const lat = Number(res && res.latitude);
    const lng = Number(res && res.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) return;

    // 真机定位回调可能每秒触发：位移小于 10 米且距上次刷新不足 2 秒时跳过，避免频繁重绘
    const now = Date.now();
    if (this.currentLoc) {
      const moved = geo.haversineMeters(this.currentLoc, { lat, lng });
      if ((moved === null || moved < 10) && now - (this.lastLocAt || 0) < 2000) return;
    }

    this.currentLoc = { lat, lng };
    this.lastLocAt = now;
    if (!this.data.locReady) this.setData({ locReady: true });
    this.refreshPlanState();
  },

  // 下一步安排与到达提醒：只依赖已加载的站点与当前位置，不重建地图
  refreshPlanState() {
    const all = [];
    this.allDays.forEach((day) => {
      day.stops.forEach((s) => {
        all.push(Object.assign({}, s, { dayLabel: day.label }));
      });
    });
    const checkedCount = all.filter(s => s.checked).length;
    const next = all.filter(s => !s.checked && model.isValidCoord(s))[0] || all.filter(s => !s.checked)[0] || null;

    let nextStep = null;
    let arrivalTip = '';
    if (next) {
      const distance = this.currentLoc ? geo.haversineMeters(this.currentLoc, next) : null;
      nextStep = {
        id: next.markerId,
        name: next.name,
        time: next.time || '',
        category: next.category || '',
        dayLabel: next.dayLabel || '',
        hasCoord: model.isValidCoord(next),
        distanceText: distance === null ? '' : geo.formatMeters(distance),
        arrived: distance !== null && geo.isArrived(this.currentLoc, next)
      };
      if (nextStep.arrived) arrivalTip = '已到达 ' + next.name + '，可进入行程打卡';
    }
    this.setData({ nextStep, arrivalTip, checkedCount });
  },

  findStopByMarkerId(markerId) {
    const id = Number(markerId) || 0;
    let hit = null;
    this.allDays.some(d => d.stops.some((s) => {
      if (s.markerId !== id) return false;
      hit = s;
      return true;
    }));
    return hit;
  },

  navigateNext() {
    const next = this.data.nextStep;
    if (!next) {
      wx.showToast({ title: '当前站点都已打卡完成', icon: 'none' });
      return;
    }
    const stop = this.findStopByMarkerId(next.id);
    if (!stop || !model.isValidCoord(stop)) {
      wx.showToast({ title: '该地点暂无坐标', icon: 'none' });
      return;
    }
    wx.openLocation({
      latitude: stop.lat,
      longitude: stop.lng,
      name: stop.name,
      address: this.city || stop.name,
      scale: 18,
      fail: () => wx.showToast({ title: '未获取到地图权限，请在真机预览', icon: 'none' })
    });
  },

  async initStopsAndMap() {
    const [, conf] = await Promise.all([
      this.loadAllDays(),
      api.amap.config().catch(() => null)
    ]);
    await this.applyAmapConfig(conf);
  },

  // 加载整段行程全部天数的站点，分配按天显著配色与全局唯一 markerId
  async loadAllDays() {
    try {
      let tid = this.tripId;
      if (!tid) {
        const resolved = await resolveCurrentTrip('', '');
        tid = resolved && resolved.tid ? String(resolved.tid) : '';
        this.tripId = tid;
      }
      if (!tid) return;

      const [trip, days] = await Promise.all([
        api.trips.get(tid).catch(() => null),
        api.trips.days(tid)
      ]);
      if (trip) {
        if (trip.city && !this.city) this.city = trip.city;
        if (trip.title) this.setData({ tripTitle: trip.title });
      }

      const dayList = Array.isArray(days) ? days : [];
      let markerSeq = 1;
      this.allDays = dayList.map((day, dIdx) => {
        const color = model.colorForDay(dIdx);
        const label = 'D' + (dIdx + 1);
        const stops = (day.items || []).filter(it => it && it.name).map((it, sIdx) => ({
          itemId: it.id,
          markerId: markerSeq++,
          name: it.name,
          time: it.time || '',
          category: it.category || '',
          seqText: label + '-' + (sIdx + 1),
          numText: String(sIdx + 1),
          color,
          lat: Number(it.lat || 0),
          lng: Number(it.lng || 0),
          checked: !!it.checked_in_at,
          checkedAt: it.checked_in_at || '',
          checkinNote: it.checkin_note || ''
        }));
        return {
          id: String(day.id),
          label,
          date: day.date ? String(day.date).slice(5).replace('-', '.') : '',
          color,
          stops
        };
      });

      const totalStops = this.allDays.reduce((sum, d) => sum + d.stops.length, 0);
      const selectedDay = this.initialDayId && this.allDays.find(d => d.id === this.initialDayId);
      let nextScope = 'all';
      if (this.initialScope === 'all' || !selectedDay) {
        nextScope = 'all';
      } else if (selectedDay.stops.length >= 2) {
        nextScope = selectedDay.id;
      } else {
        nextScope = totalStops >= 2 ? 'all' : selectedDay.id;
      }

      this.setData({ dayScope: nextScope });
      this.refreshViewState(true);
    } catch (e) { /* 保留单段降级展示 */ }
  },

  // 获取当前视图下的天数列表
  getVisibleDays() {
    if (!this.allDays.length) return [];
    if (this.data.dayScope === 'all') return this.allDays;
    const hit = this.allDays.find(d => d.id === this.data.dayScope);
    return hit ? [hit] : this.allDays;
  },

  // 构建当前视图的 roadMap（供 model.buildOverviewMarkersAndLines 消费）
  buildRoadMapForMode(mode) {
    const map = {};
    this.allDays.forEach((day) => {
      const located = day.stops.filter(model.isValidCoord);
      for (let i = 0; i < located.length - 1; i += 1) {
        const key = day.id + ':' + i;
        const cached = this.roadCache[mode + ':' + key];
        if (cached) map[key] = cached;
      }
    });
    return map;
  },

  refreshViewState(fitBounds) {
    const visibleDays = this.getVisibleDays();
    const isAll = this.data.dayScope === 'all';
    const totalStops = this.allDays.reduce((sum, d) => sum + d.stops.length, 0);
    const totalLocated = this.allDays.reduce((sum, d) => sum + d.stops.filter(model.isValidCoord).length, 0);

    const dayTabs = this.allDays.length > 1
      ? [{ id: 'all', label: '全程总览', sub: totalStops + '站', color: THEME.INK_PRIMARY }].concat(
          this.allDays.map(d => ({ id: d.id, label: d.label, sub: d.stops.length + '站', color: d.color }))
        )
      : this.allDays.map(d => ({ id: d.id, label: d.label, sub: d.stops.length + '站', color: d.color }));

    // 单天模式且 >= 2 个已定位点时显示分段芯片
    let legs = [];
    let activeStops = [];
    let legIndex = this.data.legIndex;
    if (!isAll && visibleDays.length === 1) {
      const dayLocated = visibleDays[0].stops.filter(model.isValidCoord);
      if (dayLocated.length >= 2) {
        legs = [{ key: 'all', label: '当天全程 (' + dayLocated.length + '站)' }];
        for (let i = 0; i < dayLocated.length - 1; i += 1) {
          legs.push({ key: String(i), label: (i + 1) + '→' + (i + 2) + ' ' + dayLocated[i + 1].name, fromIdx: i, toIdx: i + 1 });
        }
        if (legIndex >= legs.length) legIndex = 0;
        const pickedLeg = legs[legIndex];
        activeStops = pickedLeg && pickedLeg.key !== 'all'
          ? [dayLocated[pickedLeg.fromIdx], dayLocated[pickedLeg.toIdx]]
          : dayLocated;
      } else {
        legIndex = 0;
        activeStops = dayLocated;
      }
    } else {
      legIndex = 0;
    }

    const mode = this.data.mode;
    const roadMap = this.buildRoadMapForMode(mode);
    const activeId = this.data.activeMarkerId;

    // 统计与图例数据
    const statsList = [];
    const legendDays = visibleDays.filter(d => d.stops.length > 0).map((day) => {
      const located = day.stops.filter(model.isValidCoord);
      const daySegStats = [];
      for (let i = 0; i < located.length - 1; i += 1) {
        const seg = this.roadCache[mode + ':' + day.id + ':' + i];
        if (seg) daySegStats.push(seg);
      }
      const subtotal = sumStats(daySegStats);
      if (isAll || !legs.length || legIndex === 0) {
        statsList.push(...daySegStats);
      } else if (visibleDays.length === 1 && legs[legIndex]) {
        const singleSeg = this.roadCache[mode + ':' + day.id + ':' + legs[legIndex].fromIdx];
        if (singleSeg) statsList.push(singleSeg);
      }
      // 站间距离标注：优先真实里程/耗时，缺数据时退回直线距离
      const gaps = [];
      for (let i = 0; i < day.stops.length - 1; i += 1) {
        const fromStop = day.stops[i];
        const toStop = day.stops[i + 1];
        const fromLocIdx = located.indexOf(fromStop);
        const seg = fromLocIdx >= 0 && located[fromLocIdx + 1] === toStop
          ? this.roadCache[mode + ':' + day.id + ':' + fromLocIdx]
          : null;
        gaps.push(model.formatGap(seg, fromStop, toStop));
      }

      return {
        id: day.id,
        label: day.label,
        date: day.date,
        color: day.color,
        stopCount: day.stops.length,
        summaryText: subtotal.durationSec || subtotal.distanceMeters
          ? (subtotal.distance + ' · ' + subtotal.duration)
          : (located.length >= 2 ? '虚线示意串联' : ''),
        gaps,
        stops: day.stops.map((s, sIdx) => Object.assign({}, s, {
          hasCoord: model.isValidCoord(s),
          focused: activeId && activeId === s.markerId,
          passedLine: !!(day.stops[sIdx + 1] && day.stops[sIdx + 1].checked)
        }))
      };
    });

    const overallStats = sumStats(statsList);
    let markers = [];
    let polyline = [];
    let includePoints = [];
    let allStopsFlat = [];

    if (!isAll && visibleDays.length === 1 && legs.length && legIndex > 0 && activeStops.length === 2) {
      const day = visibleDays[0];
      const leg = legs[legIndex];
      const seg = this.roadCache[mode + ':' + day.id + ':' + leg.fromIdx];
      markers = model.buildStopMarkers(activeStops, { color: day.color, prefix: day.label, activeId });
      // 单段视图同样遵守置灰规则：终点已打卡即该段走完
      const segColor = model.isPassedLeg(activeStops[0], activeStops[1]) ? model.PASSED_COLOR : day.color;
      const line = seg && seg.points && seg.points.length >= 2
        ? model.buildRoutePolyline(seg.points, segColor, false)
        : model.buildRoutePolyline([
            { latitude: activeStops[0].lat, longitude: activeStops[0].lng },
            { latitude: activeStops[1].lat, longitude: activeStops[1].lng }
          ], segColor, true);
      polyline = line ? [line] : [];
      includePoints = activeStops.map(s => ({ latitude: s.lat, longitude: s.lng }));
      allStopsFlat = activeStops;
    } else {
      const built = model.buildOverviewMarkersAndLines(visibleDays, { activeId, roadMap });
      markers = built.markers;
      polyline = built.polylines;
      includePoints = built.includePoints;
      visibleDays.forEach(d => {
        d.stops.filter(model.isValidCoord).forEach(s => allStopsFlat.push(s));
      });
    }

    const patch = {
      dayTabs,
      legs,
      legIndex,
      legendDays,
      stops: allStopsFlat,
      totalStops,
      totalLocated,
      active: { duration: overallStats.duration, distance: overallStats.distance }
    };

    if (allStopsFlat.length >= 1) {
      patch.from = allStopsFlat[0].name;
      patch.to = allStopsFlat.length >= 2 ? allStopsFlat[allStopsFlat.length - 1].name : '';
      patch.markers = markers;
      patch.polyline = polyline;
      patch.mapReady = true;
      if (fitBounds) {
        const avgLat = includePoints.reduce((s, p) => s + p.latitude, 0) / includePoints.length;
        const avgLng = includePoints.reduce((s, p) => s + p.longitude, 0) / includePoints.length;
        patch.mapCenter = { lat: avgLat, lng: avgLng };
        patch.mapScale = allStopsFlat.length > 3 ? 11 : (allStopsFlat.length === 1 ? 14 : 12);
        patch.includePoints = includePoints.length >= 2 ? includePoints : [];
        patch.activeMarkerId = 0;
      }
    } else if (totalStops >= 1) {
      const flatNames = [];
      visibleDays.forEach(d => d.stops.forEach(s => flatNames.push(s.name)));
      patch.from = flatNames[0] || this.data.from;
      patch.to = flatNames.length >= 2 ? flatNames[flatNames.length - 1] : '';
    }

    this.setData(patch);
    this.refreshPlanState();
  },

  // 对尚未记录经纬度的站点尝试高德地理编码补齐（覆盖整段行程）
  async resolveMissingStopCoords() {
    if (!this.amapReady || !this.allDays.length) return;
    const missing = [];
    this.allDays.forEach((day) => {
      day.stops.forEach((s) => {
        if (!model.isValidCoord(s)) missing.push(s);
      });
    });
    if (!missing.length) return;

    let updated = false;
    await mapLimit(missing, 2, async (s) => {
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
    if (updated) this.refreshViewState(true);
  },

  async applyAmapConfig(conf) {
    if (!conf) {
      this.amapReady = false;
      this.setData({ note: '后端未连接，当前以彩色虚线串联已定位站点' });
      return;
    }
    if (!conf.configured) {
      this.amapReady = false;
      this.setData({ note: '未配置地图服务，当前以彩色虚线串联已定位站点' });
      return;
    }
    this.amapReady = true;
    await this.resolveMissingStopCoords();
    this.loadRoadsForView(this.data.mode);
  },

  // 按当前视图收集需要请求的道路段，并发限流为 2，逐段实时刷新折线
  async loadRoadsForView(mode) {
    if (!this.amapReady) return;
    const request = {};
    this.directionRequest = request;

    if (!this.allDays.length) {
      return this.loadSingleFallbackDirection(mode, request);
    }

    const visibleDays = this.getVisibleDays();
    const tasks = [];
    visibleDays.forEach((day) => {
      const located = day.stops.filter(model.isValidCoord);
      if (located.length < 2) return;
      if (this.data.dayScope !== 'all' && this.data.legs.length && this.data.legIndex > 0) {
        const leg = this.data.legs[this.data.legIndex];
        const cacheKey = mode + ':' + day.id + ':' + leg.fromIdx;
        if (!this.roadCache[cacheKey]) {
          tasks.push({ cacheKey, from: located[leg.fromIdx], to: located[leg.toIdx] });
        }
      } else {
        for (let i = 0; i < located.length - 1; i += 1) {
          const cacheKey = mode + ':' + day.id + ':' + i;
          if (!this.roadCache[cacheKey]) {
            tasks.push({ cacheKey, from: located[i], to: located[i + 1] });
          }
        }
      }
    });

    if (!tasks.length) {
      const missingCount = this.data.totalStops - this.data.totalLocated;
      this.setData({
        loading: false,
        routeFailed: false,
        note: this.data.stops.length >= 2
          ? (missingCount > 0 ? '已绘制彩色路线（另有 ' + missingCount + ' 站缺少坐标）' : '已按天用显著颜色串联真实路网')
          : '当前范围不足 2 个已定位地点，可切换全程总览查看'
      });
      this.refreshViewState(false);
      return;
    }

    this.setData({ loading: true, routeFailed: false, note: '已先用虚线串联，正在获取真实道路轨迹…' });
    let failedCount = 0;
    await mapLimit(tasks, 2, async (task) => {
      if (request !== this.directionRequest) return;
      try {
        const result = await api.amap.direction(model.formatCoord(task.from), model.formatCoord(task.to), API_MODE[mode]);
        const segment = model.parseDirection(result);
        if (segment.points.length >= 2) {
          this.roadCache[task.cacheKey] = segment;
          if (request === this.directionRequest) this.refreshViewState(false);
        } else {
          failedCount += 1;
        }
      } catch {
        failedCount += 1;
      }
    });

    if (request !== this.directionRequest) return;
    const missingCount = this.data.totalStops - this.data.totalLocated;
    let note = '已按天用显著颜色串联真实路网';
    if (failedCount > 0 && failedCount < tasks.length) {
      note = '部分路段暂用虚线串联（' + failedCount + ' 段未返回真实轨迹）';
    } else if (failedCount === tasks.length) {
      note = mode === 'walk'
        ? '步行轨迹暂不可用，当前显示彩色虚线串联，可切驾车查看'
        : '真实道路轨迹暂不可用，当前显示彩色虚线串联';
    } else if (missingCount > 0) {
      note = '已绘制彩色路线（另有 ' + missingCount + ' 站缺少坐标）';
    }
    this.setData({ loading: false, routeFailed: failedCount > 0, note });
  },

  // 兼容无行程仅传 from/to 参数的旧入口
  async loadSingleFallbackDirection(mode, request) {
    if (!this.data.from || !this.data.to) {
      this.setData({ loading: false, note: '当天安排不足 2 个可用地点，暂无法规划路线' });
      return;
    }
    this.setData({ loading: true, routeFailed: false, note: '正在计算路线', polyline: [] });
    try {
      const ends = await this.resolveEndpoints();
      this.endpoints = ends;
      const result = await api.amap.direction(model.formatCoord(ends.from), model.formatCoord(ends.to), API_MODE[mode]);
      const parsed = model.parseDirection(result);
      if (request !== this.directionRequest) return;
      const paths = model.withDirection(this.data.paths, mode, parsed);
      const line = model.buildRoutePolyline(parsed.points, model.DAY_COLORS[0], false);
      this.setData({
        paths,
        active: paths[this.data.mode] || paths[mode],
        markers: model.buildMarkers(ends.from, ends.to, this.data.from, this.data.to),
        polyline: line ? [line] : [],
        mapCenter: { lat: (ends.from.lat + ends.to.lat) / 2, lng: (ends.from.lng + ends.to.lng) / 2 },
        includePoints: [
          { latitude: ends.from.lat, longitude: ends.from.lng },
          { latitude: ends.to.lat, longitude: ends.to.lng }
        ],
        mapReady: true,
        loading: false,
        note: '高德实时路线'
      });
    } catch {
      if (request !== this.directionRequest) return;
      this.setData({ loading: false, routeFailed: true, note: '暂时无法计算路线，请重试' });
    }
  },

  resolveEndpoints() {
    if (this.endpoints) return Promise.resolve(this.endpoints);
    const target = this.target || {};
    const toPromise = target.lat && target.lng
      ? Promise.resolve({ lat: target.lat, lng: target.lng })
      : api.amap.geocode(this.data.to, this.city).then(res => (res && res.location) || null).catch(() => null);
    const fromPromise = api.amap.geocode(this.data.from, this.city).then(res => (res && res.location) || null).catch(() => null);
    return Promise.all([fromPromise, toPromise]).then(([from, to]) => {
      if (!from || !to) throw new Error('地址未解析出坐标');
      return { from, to };
    });
  },

  onDayScope(e) {
    const id = String(e.currentTarget.dataset.id || 'all');
    if (id === this.data.dayScope && !this.data.activeMarkerId) return;
    this.setData({ dayScope: id, legIndex: 0, activeMarkerId: 0 });
    this.refreshViewState(true);
    if (this.amapReady) this.loadRoadsForView(this.data.mode);
  },

  onLeg(e) {
    const idx = Number(e.currentTarget.dataset.index);
    if (idx === this.data.legIndex && !this.data.activeMarkerId) return;
    this.setData({ legIndex: idx, activeMarkerId: 0 });
    this.refreshViewState(true);
    if (this.amapReady) this.loadRoadsForView(this.data.mode);
  },

  onMode(e) {
    const key = e.currentTarget.dataset.key;
    if (key === this.data.mode) return;
    this.setData({ mode: key });
    this.refreshViewState(false);
    if (this.amapReady) this.loadRoadsForView(key);
  },

  retryRoute() {
    if (this.amapReady) this.loadRoadsForView(this.data.mode);
    else this.initStopsAndMap();
  },

  resetView() {
    this.setData({ activeMarkerId: 0 });
    this.refreshViewState(true);
  },

  focusStop(e) {
    const markerId = Number(e.currentTarget.dataset.id || 0);
    if (!markerId) return;
    let target = null;
    this.allDays.some(d => d.stops.some(s => {
      if (s.markerId === markerId) {
        target = s;
        return true;
      }
      return false;
    }));
    if (!target || !model.isValidCoord(target)) {
      wx.showToast({ title: '该地点暂无坐标，暂无法定位', icon: 'none' });
      return;
    }
    this.setData({
      activeMarkerId: markerId,
      includePoints: [],
      mapCenter: { lat: target.lat, lng: target.lng },
      mapScale: 15
    });
    this.refreshViewState(false);
  },

  onMarkerTap(e) {
    const markerId = Number(e && e.detail && e.detail.markerId);
    if (!markerId) return;
    this.setData({ activeMarkerId: markerId });
    this.refreshViewState(false);
  },

  navigateToStop(e) {
    const markerId = Number(e.currentTarget.dataset.id || 0);
    let target = null;
    this.allDays.some(d => d.stops.some(s => {
      if (s.markerId === markerId) {
        target = s;
        return true;
      }
      return false;
    }));
    if (!target || !model.isValidCoord(target)) {
      wx.showToast({ title: '该地点暂无坐标', icon: 'none' });
      return;
    }
    wx.openLocation({
      latitude: target.lat,
      longitude: target.lng,
      name: target.name,
      address: this.city || target.name,
      scale: 18,
      fail: () => wx.showToast({ title: '未获取到地图权限，请在真机预览', icon: 'none' })
    });
  },

  openNavigation() {
    const stops = this.data.stops || [];
    if (stops.length >= 2) {
      const showStops = (offset) => {
        const more = stops.length - offset > 6;
        const count = more ? 5 : 6;
        wx.showActionSheet({
          itemList: stops.slice(offset, offset + count)
            .map(s => (s.seqText ? s.seqText + ' ' : '') + s.name)
            .concat(more ? ['更多站点'] : []),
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

    const picked = stops[0];
    const ends = this.endpoints;
    const latitude = (picked && picked.lat) || (ends && ends.to && ends.to.lat) || Number(this.target.lat) || 0;
    const longitude = (picked && picked.lng) || (ends && ends.to && ends.to.lng) || Number(this.target.lng) || 0;
    if (!latitude || !longitude) {
      wx.showToast({ title: '当前地点暂无坐标，请先在日程中补充地点位置', icon: 'none' });
      return;
    }

    const name = (picked && picked.name) || this.target.name || this.data.to;
    wx.openLocation({
      latitude,
      longitude,
      name,
      address: this.target.address || this.city || name,
      scale: 18,
      fail: () => wx.showToast({ title: '未获取到地图权限，请在真机预览', icon: 'none' })
    });
  }
});
