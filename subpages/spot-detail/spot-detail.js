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
    joinVisible: false,
    joinLoading: false,
    joinError: '',
    joinOffline: false,
    trips: [],
    tripNames: [],
    tripIndex: 0,
    days: [],
    selectedDayId: '',
    submitting: false
  },

  onLoad(options) {
    const id = options.id || options.spotId || '';
    let name = options.name || '';
    try {
      name = decodeURIComponent(name);
    } catch (error) {
      // 来自其他页面的名称也可能已经解码。
    }
    this.spotQuery = { id, name, source: options.source };
    if (options.source !== 'amap') {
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

  createTrip() {
    const city = this.data.spot.city;
    this.closeJoin();
    nav.navigateTo({
      url: '/subpages/trip-edit/trip-edit' + (city ? '?city=' + encodeURIComponent(city) : ''),
      events: { tripCreated: () => { this.resumeJoin = true; } }
    });
  },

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

  async openJoin() {
    const spot = this.data.spot;
    if (!spot || this.data.joinLoading || this.data.submitting) return;
    const request = {};
    this.joinRequest = request;
    this.joinSpot = spot;
    this.setData({
      joinVisible: true,
      joinSpotName: spot.name,
      joinLoading: true,
      joinError: '',
      joinOffline: false,
      trips: [],
      tripNames: [],
      days: [],
      selectedDayId: ''
    });
    try {
      const { trips, offline } = await model.getTripChoices(spot);
      if (this.unloaded || this.joinRequest !== request) return;
      this.setData({ trips, tripNames: trips.map(trip => trip.name), joinLoading: false, joinOffline: offline });
      const current = getApp().globalData.currentTripId;
      this.selectTrip(Math.max(0, trips.findIndex(t => String(t.id) === String(current))));
    } catch (error) {
      if (this.unloaded || this.joinRequest !== request) return;
      this.setData({ joinLoading: false, joinError: '行程暂不可用，请重试' });
    }
  },

  selectTrip(index) {
    const trip = this.data.trips[index];
    const days = trip ? trip.days : [];
    const firstAvailable = days.find(day => !day.joined);
    this.setData({ tripIndex: index, days, selectedDayId: firstAvailable ? firstAvailable.id : '' });
  },

  changeTrip(event) {
    this.selectTrip(Number(event.detail.value));
  },

  selectDay(event) {
    const id = event.currentTarget.dataset.id;
    const day = this.data.days.find(item => item.id === id);
    if (day && !day.joined) this.setData({ selectedDayId: id });
  },

  async confirmJoin() {
    const { selectedDayId, submitting, joinOffline } = this.data;
    const spot = this.joinSpot;
    if (!spot || !selectedDayId || submitting) return;
    const trip = this.data.trips[this.data.tripIndex];
    if (!trip) return;
    this.setData({ submitting: true });
    try {
      const added = await model.joinTrip(spot, trip.id, selectedDayId, joinOffline);
      if (this.unloaded) return;
      this.setData({ joinVisible: false });
      let title = '该日期已加入';
      if (added) title = '已加入行程';
      wx.showToast({ title, icon: 'none' });
    } catch (error) {
      wx.showToast({ title: error.message || '加入失败，请重试', icon: 'none' });
    } finally {
      if (!this.unloaded) this.setData({ submitting: false });
    }
  },

  closeJoin() {
    if (this.data.submitting) return;
    this.joinRequest = null;
    this.joinSpot = null;
    this.setData({ joinVisible: false, joinLoading: false });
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
  },

  noop() {}
});
