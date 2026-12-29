const join = require('../../pages/favorites/join');
const model = require('../../pages/favorites/model');
const local = require('../../pages/favorites/local');
const nav = require('../../utils/nav');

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
    mapCenter: { lat: 0, lng: 0 },
    mapMarkers: [],
    mapScale: 15,
    loadError: '',
    ...join.initial()
  },

  // 顶部地图数据：有坐标即以该地点为中心打点展示
  buildMap(spot) {
    if (!spot || !model.hasCoordinates(spot)) {
      return { mapAvailable: false, mapMarkers: [] };
    }
    const lat = Number(spot.latitude);
    const lng = Number(spot.longitude);
    return {
      mapAvailable: true,
      mapCenter: { lat, lng },
      mapMarkers: [{
        id: 1,
        latitude: lat,
        longitude: lng,
        iconPath: '/images/trips/icons/pin.png',
        width: 28,
        height: 34,
        callout: {
          content: spot.name || '目的地',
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
    // 行程安排带过来的坐标：先据此渲染地图，接口返回更完整资料后再合并
    const passedLat = Number(options.lat);
    const passedLng = Number(options.lng);
    if (Number.isFinite(passedLat) && Number.isFinite(passedLng) && (passedLat !== 0 || passedLng !== 0)) {
      this.spotQuery.latitude = passedLat;
      this.spotQuery.longitude = passedLng;
      let city = options.city || '';
      try { city = decodeURIComponent(city); } catch (_) {}
      this.spotQuery.city = city;
      const initialSpot = {
        id,
        name,
        city,
        latitude: passedLat,
        longitude: passedLng
      };
      this.setData(Object.assign({ spot: initialSpot, loading: false }, this.buildMap(initialSpot)));
    }
    if (options.tripId) this.joinTarget = { tripId: options.tripId, dayId: options.dayId };
    if (!this.data.spot && options.source !== 'amap' && options.source !== 'guide') {
      const cached = local.getSpot(id, name);
      if (cached) {
        this.setData(Object.assign({
          spot: cached,
          loading: false
        }, this.buildMap(cached)));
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
      // 接口查不到该地点，但行程安排已给坐标：保留已有信息，仍展示地图而非错误页
      if (!spot && this.data.spot && this.spotQuery.latitude !== undefined) {
        spot = this.data.spot;
      }
      // 接口未反查到坐标时，保留行程安排传入的坐标，保证地图不消失
      if (spot && !model.hasCoordinates(spot) && this.spotQuery.latitude !== undefined) {
        spot.latitude = this.spotQuery.latitude;
        spot.longitude = this.spotQuery.longitude;
        if (!spot.city && this.spotQuery.city) spot.city = this.spotQuery.city;
      }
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
      }, this.buildMap(spot)));
    } catch (error) {
      if (this.unloaded || this.spotRequest !== request) return;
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

  viewMap() {
    const spot = this.data.spot;
    if (!spot || !model.hasCoordinates(spot)) return;
    wx.openLocation({
      latitude: spot.latitude,
      longitude: spot.longitude,
      name: spot.name,
      address: spot.address,
      scale: 16,
      fail: () => wx.showToast({ title: '地图暂不可用，请稍后重试', icon: 'none' })
    });
  }
});
