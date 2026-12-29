const geo = require('../../utils/geo');

function decode(value) {
  const text = value == null ? '' : String(value);
  try { return decodeURIComponent(text); } catch (_) { return text; }
}

Page({
  data: {
    ready: false,
    emptyText: '正在定位…',
    latitude: 0,
    longitude: 0,
    scale: 15,
    markers: [],
    name: '',
    address: '',
    city: '',
    precise: true
  },

  onLoad(options) {
    const opts = options || {};
    const name = decode(opts.name) || '目的地';
    const city = decode(opts.city);
    const address = decode(opts.address);
    const point = geo.resolveMapPoint({ name, city, lat: opts.lat, lng: opts.lng });
    if (!point) {
      this.setData({ emptyText: '暂无可定位的位置，请返回重试' });
      return;
    }
    const precise = !!point.precise;
    const resolvedCity = point.city || city;
    const resolvedAddress = address || (precise ? resolvedCity : (resolvedCity || '所在城市') + ' · 大致位置') || name;
    this.destination = {
      latitude: point.lat,
      longitude: point.lng,
      name,
      address: resolvedAddress,
      city: resolvedCity,
      precise
    };
    this.setData({
      ready: true,
      latitude: point.lat,
      longitude: point.lng,
      scale: precise ? 15 : 11,
      markers: [{
        id: 1,
        latitude: point.lat,
        longitude: point.lng,
        iconPath: '/images/trips/icons/pin.png',
        width: 30,
        height: 36,
        callout: {
          content: name,
          color: '#FFFFFF',
          fontSize: 12,
          borderRadius: 10,
          bgColor: '#1C3D33',
          padding: 6,
          display: 'ALWAYS'
        }
      }],
      name,
      address: resolvedAddress,
      city: resolvedCity,
      precise
    }, () => {
      this.mapCtx = wx.createMapContext('navMap', this);
    });
  },

  onReady() {
    if (!this.mapCtx && this.data.ready) this.mapCtx = wx.createMapContext('navMap', this);
  },

  onUnload() {
    clearTimeout(this.navTimer);
  },

  // 右下角「去这里」：指定高德地图打开导航（MapContext.openMapApp，基础库 2.14.0+）
  goHere() {
    const dest = this.destination;
    if (!dest || this.navigating) return;
    this.navigating = true;
    clearTimeout(this.navTimer);
    this.navTimer = setTimeout(() => { this.navigating = false; }, 800);
    const ctx = this.mapCtx || wx.createMapContext('navMap', this);
    const fallback = (err) => this.openBuiltinMap(dest, err);
    if (ctx && typeof ctx.openMapApp === 'function') {
      try {
        ctx.openMapApp({
          latitude: dest.latitude,
          longitude: dest.longitude,
          destination: dest.name,
          preferApplication: 'amap',
          success: () => {},
          fail: (err) => fallback(err)
        });
        return;
      } catch (err) {
        fallback(err);
        return;
      }
    }
    fallback();
  },

  // 开发者工具未模拟高德 App / 手机未装高德时：退回微信内置地图（其「去这里」仍可选择地图 App）
  openBuiltinMap(dest, err) {
    if (err) console.warn('[map-nav] openMapApp 失败，改用微信内置地图:', err && err.errMsg);
    wx.showToast({ title: '未能拉起高德地图，请确认已安装', icon: 'none' });
    wx.openLocation({
      latitude: dest.latitude,
      longitude: dest.longitude,
      name: dest.name,
      address: dest.address,
      scale: dest.precise ? 16 : 12,
      fail: () => wx.showToast({ title: '地图暂不可用，请稍后重试', icon: 'none' })
    });
  }
});