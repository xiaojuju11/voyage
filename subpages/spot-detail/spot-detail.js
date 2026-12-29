const join = require('../../pages/favorites/join');
const model = require('../../pages/favorites/model');
const local = require('../../pages/favorites/local');
const nav = require('../../utils/nav');
const geo = require('../../utils/geo');

Page({
  data: {
    spot: null,
    loading: true,
    favorite: false,
    favoriteId: '',
    favoriteBusy: false,
    checkingFavorite: true,
    favoritesOffline: false,
    mapAvailable: false,
    mapPrecise: false,
    mapCity: '',
    mapCenter: { lat: 0, lng: 0 },
    mapMarkers: [],
    mapScale: 15,
    loadError: '',
    ...join.initial()
  },

  // 顶部地图数据：精确坐标 → 常见地标 → 城市中心兜底，保证每个安排点进来都有地图
  buildMap(spot, fallbackCity) {
    const point = geo.resolveMapPoint({
      name: spot && spot.name,
      city: (spot && spot.city) || fallbackCity || '',
      lat: spot && spot.latitude,
      lng: spot && spot.longitude
    });
    if (!point) {
      return { mapAvailable: false, mapPrecise: false, mapCity: '', mapMarkers: [] };
    }
    const precise = !!point.precise;
    const name = (spot && spot.name) || point.city || '目的地';
    const calloutText = precise ? name : ((point.city || '所在城市') + ' · 大致位置');
    return {
      mapAvailable: true,
      mapPrecise: precise,
      mapCity: point.city || '',
      mapScale: precise ? 15 : 11,
      mapCenter: { lat: point.lat, lng: point.lng },
      mapMarkers: [{
        id: 1,
        latitude: point.lat,
        longitude: point.lng,
        iconPath: '/images/trips/icons/pin.png',
        width: 28,
        height: 34,
        callout: {
          content: calloutText,
          color: '#FFFFFF',
          fontSize: 12,
          borderRadius: 10,
          bgColor: '#1C3D33',
          padding: 6,
          display: 'ALWAYS'
        }
      }]
    };
  },

  onLoad(options) {
    let id = options.id || options.spotId || '';
    try { id = decodeURIComponent(id); } catch (_) {}
    let name = options.name || '';
    try {
      name = decodeURIComponent(name);
    } catch (error) {
      // 来自其他页面的名称也可能已经解码。
    }
    this.spotQuery = { id, name, source: options.source };
    let city = options.city || '';
    try { city = decodeURIComponent(city); } catch (_) {}
    this.spotQuery.city = city;
    // 行程安排带过来的坐标：先据此渲染地图，接口返回更完整资料后再合并
    const passedLat = Number(options.lat);
    const passedLng = Number(options.lng);
    if (Number.isFinite(passedLat) && Number.isFinite(passedLng) && (passedLat !== 0 || passedLng !== 0)) {
      this.spotQuery.latitude = passedLat;
      this.spotQuery.longitude = passedLng;
      const initialSpot = {
        id,
        name,
        city,
        latitude: passedLat,
        longitude: passedLng
      };
      this.setData(Object.assign({ spot: initialSpot, loading: false }, this.buildMap(initialSpot, city)));
    } else if (city && name && !this.data.spot) {
      // 安排没带坐标但知道城市：先按城市/地标定位渲染地图，接口返回后再细化
      const placeholder = { id, name, city };
      this.setData(Object.assign({ spot: placeholder, loading: false }, this.buildMap(placeholder, city)));
    }
    if (options.tripId) this.joinTarget = { tripId: options.tripId, dayId: options.dayId };
    if (!this.data.spot && options.source !== 'amap' && options.source !== 'guide') {
      const cached = local.getSpot(id, name);
      if (cached) {
        this.setData(Object.assign({
          spot: cached,
          loading: false
        }, this.buildMap(cached, city)));
      }
    }
  },

  onShow() {
    this.loadSpot().then(() => {
      if (this.resumeJoin && !this.unloaded && this.data.spot && !this.data.loadError) {
        this.resumeJoin = false;
        this.openJoin();
      }
    });
  },

  onHide() {
    this.closeJoin();
  },

  onUnload() {
    this.unloaded = true;
  },

  async loadSpot() {
    const request = {};
    this.spotRequest = request;
    this.setData({ checkingFavorite: true });
    if (!this.data.spot) {
      this.setData({ loading: true, loadError: '' });
    } else if (this.data.loadError) {
      this.setData({ loadError: '' });
    }
    try {
      let spot = await model.getSpot(this.spotQuery);
      // 接口查不到该地点，但已有行程带来的名称/城市：保留已有信息，仍展示地图而非错误页
      if (!spot && this.data.spot) {
        spot = this.data.spot;
      }
      if (!spot && this.spotQuery.name && this.spotQuery.city) {
        spot = { id: this.spotQuery.id || '', name: this.spotQuery.name, city: this.spotQuery.city };
      }
      // 接口未反查到坐标时，保留行程安排传入的坐标，保证地图不消失
      if (spot && !model.hasCoordinates(spot) && this.spotQuery.latitude !== undefined) {
        spot.latitude = this.spotQuery.latitude;
        spot.longitude = this.spotQuery.longitude;
      }
      if (spot && !spot.city && this.spotQuery.city) spot.city = this.spotQuery.city;
      let favoriteId = '';
      let favoritesOffline = false;
      if (spot) {
        const result = await model.getFavorites(spot.source === 'local');
        const favorite = result.spots.find(item =>
          (item.source === spot.source && item.id === spot.id) ||
          (item.name === spot.name && (!spot.city || !item.city || item.city === spot.city))
        );
        favoriteId = favorite ? favorite.favoriteId : '';
        favoritesOffline = result.offline;
      }
      if (this.unloaded || this.spotRequest !== request) return;
      this.setData(Object.assign({
        spot,
        loading: false,
        checkingFavorite: false,
        favoriteId,
        favorite: !!favoriteId,
        favoritesOffline,
        loadError: spot ? '' : '暂未找到这个地点'
      }, this.buildMap(spot, this.spotQuery.city)));
    } catch (error) {
      if (this.unloaded || this.spotRequest !== request) return;
      // 已有行程带来的地点信息时继续展示（地图按城市兜底），不切到错误页
      if (this.data.spot) {
        this.setData({ loading: false, checkingFavorite: false });
        return;
      }
      this.setData({ loading: false, loadError: '地点详情暂不可用，请重试' });
    }
  },

  onPhotoError() {
    this.setData({ 'spot.image': '' });
  },

  ...join.methods,

  goFavorites() {
    if (getCurrentPages().length > 1) {
      nav.navigateBack({ delta: 1 });
      return;
    }
    nav.switchTab({ url: '/pages/favorites/favorites' });
  },

  async toggleFavorite() {
    const { spot, favorite, favoriteId, favoriteBusy, favoritesOffline } = this.data;
    if (!spot || favoriteBusy || (favoritesOffline && spot.source !== 'local')) return;
    this.setData({ favoriteBusy: true });
    try {
      let savedId = favoriteId;
      if (favorite && !savedId) {
        const { spots } = await model.getFavorites();
        const match = spots.find(item =>
          (item.source === spot.source && item.id === spot.id) ||
          (item.name === spot.name && (!spot.city || !item.city || item.city === spot.city))
        );
        savedId = match ? match.favoriteId : '';
        if (!savedId) throw new Error('无法确认收藏记录，请重试');
      }
      const id = await model.setFavorite(spot, !favorite, savedId);
      if (this.unloaded) return;
      this.setData({ favorite: !favorite, favoriteId: id });
      const title = favorite ? '已取消收藏' : '已收藏';
      wx.showToast({ title, icon: 'none' });
    } catch (error) {
      wx.showToast({ title: error.message || '保存失败，请重试', icon: 'none' });
    } finally {
      if (!this.unloaded) this.setData({ favoriteBusy: false });
    }
  },

  // 左下角「查看地图」：进入全屏地图页，右下角「去这里」可直接拉起高德地图导航
  viewMap() {
    const spot = this.data.spot;
    if (!spot || !this.data.mapAvailable) return;
    const center = this.data.mapCenter;
    const parts = ['name=' + encodeURIComponent(spot.name || '')];
    if (this.data.mapPrecise) {
      parts.push('lat=' + center.lat, 'lng=' + center.lng);
    }
    const city = this.data.mapCity || spot.city || '';
    if (city) parts.push('city=' + encodeURIComponent(city));
    if (spot.address) parts.push('address=' + encodeURIComponent(spot.address));
    nav.navigateTo({ url: '/subpages/map-nav/map-nav?' + parts.join('&') });
  }
});
