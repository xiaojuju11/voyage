// 我的 s15 —— Owner: zxj（2026-12-01 从 csh 接手）
// 用户资料优先走 api.auth.profile() 实时接口，失败回落本地登录缓存；
// 清缓存只清临时文件与 cache 前缀 key，保留登录态与已保存的业务数据。

const api = require('../../utils/api.js');
const auth = require('../../utils/auth.js');

// 首屏可能早于 App 的静默登录，登录完成后再拉一次实时资料。
function onLoginReady(callback) {
  if (auth.getToken()) return () => {};
  const app = getApp();
  const previous = app.userInfoReadyCallback;
  function ready(user) {
    unsubscribe();
    if (previous) previous.call(app, user);
    callback();
  }
  function unsubscribe() {
    if (app.userInfoReadyCallback === ready) app.userInfoReadyCallback = previous;
  }
  app.userInfoReadyCallback = ready;
  return unsubscribe;
}

// 只清临时缓存前缀，不动 token / user 与各模块业务数据。
function isTransientKey(key) {
  return /^voyagr\..*\.cache\./.test(key);
}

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
    this.stopLoginListener = onLoginReady(() => this.refreshUser());
    this.refreshUser();
  },

  // 实时资料优先，失败回落登录缓存；后端未启动时也不误报"未登录"。
  async refreshUser() {
    const token = auth.getToken();
    if (!token) {
      this.applyUser(null);
      return;
    }
    try {
      const user = await api.auth.profile();
      this.applyUser(user);
    } catch (e) {
      this.applyUser(auth.getUser());
    }
  },

  applyUser(user) {
    const u = user || {};
    const nickname = u.nickname || '旅行者';
    this.setData({
      nickname,
      avatarUrl: u.avatar || '',
      avatarText: nickname.slice(0, 1),
      userStatus: auth.getToken() ? '微信已登录' : '暂未登录'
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
      // 1) 清 cache 前缀的临时 key（保留登录态与业务数据）
      const keys = wx.getStorageInfoSync().keys || [];
      keys.filter(isTransientKey).forEach(key => wx.removeStorageSync(key));
      // 2) 清本机临时图片文件，对应弹层文案"图片和临时数据"
      try {
        const saved = wx.getSavedFileListSync ? wx.getSavedFileListSync() : { fileList: [] };
        (saved.fileList || []).forEach(file => {
          try { wx.removeSavedFile({ filePath: file.filePath }); } catch (e) {}
        });
      } catch (e) {}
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
