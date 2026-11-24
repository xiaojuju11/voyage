// 路线与地图 s07 —— Owner: ljy
// 真实路线：先 api.amap.config() 判断 key 是否配置，配置了才请求 geocode + direction；
// 未配置 key / 后端未启动 / 请求失败都回落本地估算，页面不白屏、不弹技术错误文案。

const api = require('../../utils/api.js');
const model = require('./model.js');

Page({
  data: {
    mode: 'car',
    segs: model.MODES,
    from: model.DEFAULT_ROUTE.from,
    to: model.DEFAULT_ROUTE.to,
    active: { duration: model.DEFAULT_ROUTE.duration, distance: model.DEFAULT_ROUTE.distance },
    paths: model.buildPaths(model.DEFAULT_ROUTE),
    note: '示意地图 · 离线估算',
    loading: false,
    mapReady: false,
    markers: [],
    polyline: [],
    mapCenter: { lat: model.DEFAULT_ROUTE.lat, lng: model.DEFAULT_ROUTE.lng },
    mapScale: 14
  },

  onLoad(options) {
    const parsed = model.parseQuery(options);
    this.city = parsed.city;
    this.target = parsed.target;
    this.realPaths = {}; // 各模式的真实结果缓存，避免重复请求（禁止轮询）
    this.amapReady = false;

    this.setData({
      from: parsed.from,
      to: parsed.to,
      paths: parsed.paths,
      active: parsed.paths[this.data.mode],
      mapCenter: { lat: parsed.target.lat, lng: parsed.target.lng }
    });
    wx.setNavigationBarTitle({ title: '路线查询' });

    this.checkAmap();
  },

  // ---------- 高德能力是否可用 ----------
  checkAmap() {
    api.amap
      .config()
      .then((conf) => {
        if (!conf || !conf.configured) {
          this.amapReady = false;
          this.setData({ note: '示意地图 · 离线估算（未配置地图服务）' });
          return;
        }
        this.amapReady = true;
        this.setData({ note: '高德实时路线' });
        this.loadDirection(this.data.mode);
      })
      .catch(() => {
        this.amapReady = false;
        this.setData({ note: '示意地图 · 离线估算（后端未连接）' });
      });
  },

  // ---------- 真实路线 ----------
  loadDirection(mode) {
    if (this.realPaths[mode]) {
      this.applyReal(mode, this.realPaths[mode]);
      return;
    }
    if (!this.amapReady || this.loading) return;

    this.setData({ loading: true });
    this.resolveEndpoints()
      .then((points) => {
        this.endpoints = points;
        return api.amap
          .direction(model.formatCoord(points.from), model.formatCoord(points.to), mode)
          .then((data) => model.parseDirection(data));
      })
      .then((parsed) => {
        this.realPaths[mode] = parsed;
        this.applyReal(mode, parsed);
      })
      .catch(() => {
        // 技术错误文案不直接展示，只给轻提示并保留估算
        this.setData({ loading: false, note: '网络慢，已用估算' });
        wx.showToast({ title: '网络慢，已用估算', icon: 'none' });
      });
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
      ? [{ points: parsed.points, color: '#2E5FA3', width: 6, arrowLine: true }]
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

  // 唤起微信内置地图；优先用解析出的终点坐标
  openNavigation() {
    const ends = this.endpoints;
    const latitude = (ends && ends.to && ends.to.lat) || Number(this.target.lat) || model.DEFAULT_ROUTE.lat;
    const longitude = (ends && ends.to && ends.to.lng) || Number(this.target.lng) || model.DEFAULT_ROUTE.lng;

    wx.openLocation({
      latitude,
      longitude,
      name: this.target.name || this.data.to,
      address: this.target.address || model.DEFAULT_ROUTE.address,
      scale: 18,
      fail: () => {
        wx.showToast({ title: '未获取到地图权限，请在真机预览', icon: 'none' });
      }
    });
  }
});
