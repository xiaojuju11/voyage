const model = require('../favorites/model');

Page({
  data: {
    spot: null,
    favorite: false,
    loadError: '',
    joinVisible: false,
    trips: [],
    tripNames: [],
    tripIndex: 0,
    days: [],
    selectedDayId: '',
    submitting: false
  },

  onLoad(options) {
    this.spotId = options.id || options.spotId || 'jiaxiu';
    this.loadSpot();
  },

  onShow() {
    if (this.spotId) this.loadSpot();
  },

  onHide() {
    this.closeJoin();
  },

  loadSpot() {
    const spot = model.getSpot(this.spotId);
    if (!spot) {
      this.setData({ spot: null, loadError: '暂未找到这个地点' });
      return;
    }
    try {
      const favorite = model.getFavorites().some(item => item.id === spot.id);
      this.setData({ spot, favorite, loadError: '' });
    } catch (error) {
      this.setData({ loadError: '地点数据读取失败，请重试' });
    }
  },

  goFavorites() {
    wx.switchTab({ url: '/pages/favorites/favorites' });
  },

  toggleFavorite() {
    try {
      const favorite = !this.data.favorite;
      model.setFavorite(this.spotId, favorite);
      this.setData({ favorite });
      wx.showToast({ title: favorite ? '已收藏' : '已取消收藏', icon: 'none' });
    } catch (error) {
      wx.showToast({ title: '保存失败，请重试', icon: 'none' });
    }
  },

  openJoin() {
    try {
      const trips = model.getTripChoices(this.spotId);
      this.setData({ trips, tripNames: trips.map(trip => trip.name), joinVisible: true });
      this.selectTrip(0);
    } catch (error) {
      wx.showToast({ title: '行程读取失败，请重试', icon: 'none' });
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

  confirmJoin() {
    if (!this.data.selectedDayId || this.data.submitting) return;
    const trip = this.data.trips[this.data.tripIndex];
    if (!trip) return;
    this.setData({ submitting: true });
    try {
      const added = model.joinTrip(this.spotId, trip.id, this.data.selectedDayId);
      this.setData({ joinVisible: false });
      wx.showToast({ title: added ? '已保存到示例行程' : '该日期已加入', icon: 'none' });
    } catch (error) {
      wx.showToast({ title: '加入失败，请重试', icon: 'none' });
    } finally {
      this.setData({ submitting: false });
    }
  },

  closeJoin() {
    this.setData({ joinVisible: false });
  },

  viewMap() {
    const spot = this.data.spot;
    if (!spot) return;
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
