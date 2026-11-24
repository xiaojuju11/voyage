const model = require('./model');

Page({
  data: { spots: [], loadError: '', busyId: '' },

  onShow() {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ selected: 2 });
    }
    this.loadFavorites();
  },

  loadFavorites() {
    try {
      this.setData({ spots: model.getFavorites(), loadError: '' });
    } catch (error) {
      this.setData({ loadError: '收藏读取失败，请重试' });
    }
  },

  openSpot(event) {
    wx.navigateTo({ url: '/pages/spot-detail/spot-detail?id=' + encodeURIComponent(event.currentTarget.dataset.id) });
  },

  openExample() {
    wx.navigateTo({ url: '/pages/spot-detail/spot-detail?id=jiaxiu' });
  },

  removeFavorite(event) {
    if (this.data.busyId) return;
    const id = event.currentTarget.dataset.id;
    this.setData({ busyId: id });
    wx.showModal({
      title: '取消收藏？',
      content: '取消后，可在地点详情中重新收藏。',
      confirmText: '取消收藏',
      confirmColor: '#2E5FA3',
      success: result => {
        if (!result.confirm) return;
        try {
          model.setFavorite(id, false);
          this.loadFavorites();
          wx.showToast({ title: '已取消收藏', icon: 'none' });
        } catch (error) {
          wx.showToast({ title: '保存失败，请重试', icon: 'none' });
        }
      },
      complete: () => this.setData({ busyId: '' })
    });
  }
});
