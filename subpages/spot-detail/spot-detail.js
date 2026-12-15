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
    loadError: '',
    ...join.initial()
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
    if (options.tripId) this.joinTarget = { tripId: options.tripId, dayId: options.dayId };
    if (options.source !== 'amap' && options.source !== 'guide') {
      const cached = local.getSpot(id, name);
      if (cached) {
        this.setData({
          spot: cached,
          mapAvailable: model.hasCoordinates(cached),
          loading: false
        });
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
      const spot = await model.getSpot(this.spotQuery);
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
      this.setData({
        spot,
        loading: false,
        checkingFavorite: false,
        favoriteId,
        favorite: !!favoriteId,
        favoritesOffline,
        mapAvailable: !!spot && model.hasCoordinates(spot),
        loadError: spot ? '' : '暂未找到这个地点'
      });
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
