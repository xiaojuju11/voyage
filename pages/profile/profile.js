const model = require('../favorites/model');
const auth = require('../../utils/auth');

Page({
  data: {
    topInset: 44,
    nickname: '旅行者',
    avatarUrl: '',
    avatarText: '旅',
    userStatus: '暂未登录',
    clearVisible: false,
    clearing: false
  },

  onLoad() {
    const windowInfo = wx.getWindowInfo();
    const capsule = wx.getMenuButtonBoundingClientRect();
    const navigationBottom = Math.max(windowInfo.statusBarHeight + 44, capsule.bottom + 12);
    this.setData({ topInset: navigationBottom });
  },

  onShow() {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ selected: 3 });
    }
    this.stopLoginListener = model.onLoginReady(() => this.refreshUser());
    this.refreshUser();
  },

  refreshUser() {
    const token = auth.getToken();
    const user = token ? auth.getUser() || {} : {};
    const nickname = user.nickname || user.nickName || '旅行者';
    this.setData({
      nickname,
      avatarUrl: user.avatar || user.avatarUrl || '',
      avatarText: nickname.slice(0, 1),
      userStatus: token ? '微信已登录' : '暂未登录'
    });
  },

  onHide() {
    if (this.stopLoginListener) this.stopLoginListener();
    this.closeClear();
  },

  onUnload() {
    if (this.stopLoginListener) this.stopLoginListener();
  },

  avatarFailed() {
    this.setData({ avatarUrl: '' });
  },

  goTrips() {
    wx.switchTab({ url: '/pages/trips/trips' });
  },

  goFavorites() {
    wx.switchTab({ url: '/pages/favorites/favorites' });
  },

  goAbout() {
    wx.navigateTo({ url: '/pages/about/about' });
  },

  openClear() {
    this.setTabBarCovered(true);
    this.setData({ clearVisible: true });
  },

  setTabBarCovered(covered) {
    const tabBar = this.getTabBar();
    if (!tabBar) return;
    // 自定义导航与页面分层渲染。临时移出导航，避免确认框打开时仍可点击。
    // 通过组件动画操作现有实例，关闭时恢复，不修改公共组件文件。
    if (covered) {
      const windowHeight = wx.getWindowInfo().windowHeight;
      tabBar.animate('.tabbar', [{ translateY: 0 }, { translateY: windowHeight }], 1);
    } else {
      tabBar.clearAnimation('.tabbar');
    }
  },

  closeClear() {
    if (this.data.clearing || !this.data.clearVisible) return;
    this.setData({ clearVisible: false });
    this.setTabBarCovered(false);
  },

  confirmClear() {
    if (this.data.clearing) return;
    this.setData({ clearing: true });
    try {
      model.clearCache();
      this.setData({ clearVisible: false });
      this.setTabBarCovered(false);
      wx.showToast({ title: '临时缓存已清理', icon: 'success' });
    } catch (error) {
      wx.showToast({ title: '清理失败，请重试', icon: 'none' });
    } finally {
      this.setData({ clearing: false });
    }
  },

  noop() {}
});
