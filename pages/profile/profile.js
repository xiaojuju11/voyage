// 我的 s15 —— Owner: zxj（2026-12-01 从 csh 接手）
// 用户资料优先走 api.auth.profile() 实时接口，失败回落本地登录缓存；
// 清缓存只清临时文件与 cache 前缀 key，保留登录态与已保存的业务数据。

const api = require('../../utils/api.js');
const auth = require('../../utils/auth.js');
const nav = require('../../utils/nav.js');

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
  return /^voyage\..*\.cache(?:\.|$)/.test(key);
}

Page({
  data: {
    topInset: 44,
    nickname: '旅行者',
    avatarUrl: '',
    avatarText: '旅',
    userStatus: '暂未登录',
    tripCount: null,
    favCount: null,
    editVisible: false,
    nickInput: '',
    savingNick: false,
    clearVisible: false,
    clearing: false
  },

  onLoad() {
    const windowInfo = wx.getWindowInfo();
    const capsule = wx.getMenuButtonBoundingClientRect();
    const navigationBottom = Math.max(windowInfo.statusBarHeight + 44, capsule.bottom + 12);
    const cachedUser = auth.getUser();
    const u = cachedUser || {};
    const nickname = u.nickname || '旅行者';
    this.setData({
      topInset: navigationBottom,
      nickname,
      avatarUrl: u.avatar || '',
      avatarText: nickname.slice(0, 1),
      userStatus: auth.getToken() ? '微信已登录' : '暂未登录'
    });
  },

  onShow() {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ selected: 3 });
    }
    this.stopLoginListener = onLoginReady(() => this.refreshUser());
    this.refreshUser();
  },

  // 实时资料优先，未登录时自动触发静默登录，失败回落登录缓存。
  async refreshUser() {
    try {
      if (!auth.getToken()) await auth.login();
      const [user, trips, favs] = await Promise.all([
        api.auth.profile(),
        api.trips.list().catch(() => null),
        api.spots.favorites({ limit: 1 }).catch(() => null)
      ]);
      const u = user || {};
      const nickname = u.nickname || '旅行者';
      const patch = {
        nickname,
        avatarUrl: u.avatar || '',
        avatarText: nickname.slice(0, 1),
        userStatus: auth.getToken() ? '微信已登录' : '暂未登录'
      };
      if (Array.isArray(trips)) patch.tripCount = trips.length;
      if (favs && typeof favs.total === 'number') patch.favCount = favs.total;
      this.setData(patch);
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
    this.closeEditProfile();
  },

  onUnload() {
    if (this.stopLoginListener) this.stopLoginListener();
  },

  openEditProfile() {
    if (!auth.getToken()) {
      wx.showToast({ title: '请先登录后再修改资料', icon: 'none' });
      return;
    }
    this.setTabBarCovered(true);
    this.setData({ editVisible: true, nickInput: this.data.nickname || '' });
  },

  closeEditProfile() {
    if (this.data.savingNick || !this.data.editVisible) return;
    this.setData({ editVisible: false });
    this.setTabBarCovered(false);
  },

  onNickInput(e) {
    this.setData({ nickInput: e.detail.value });
  },

  async saveProfile() {
    if (this.data.savingNick) return;
    const nickname = (this.data.nickInput || '').trim();
    if (!nickname) {
      wx.showToast({ title: '昵称不能为空', icon: 'none' });
      return;
    }
    this.setData({ savingNick: true });
    try {
      const updated = await api.auth.updateProfile({ nickname });
      const prev = auth.getUser() || {};
      try { wx.setStorageSync(auth.USER_KEY, Object.assign({}, prev, updated)); } catch (e) {}
      this.applyUser(updated);
      this.setData({ editVisible: false, savingNick: false });
      this.setTabBarCovered(false);
      wx.showToast({ title: '昵称已更新', icon: 'success' });
    } catch (err) {
      this.setData({ savingNick: false });
      wx.showToast({ title: (err && err.message) || '保存失败，请重试', icon: 'none' });
    }
  },

  avatarFailed() {
    this.setData({ avatarUrl: '' });
  },

  goTrips() {
    nav.switchTab({ url: '/pages/trips/trips' });
  },

  goFavorites() {
    nav.switchTab({ url: '/pages/favorites/favorites' });
  },

  goBudget() {
    nav.navigateTo({ url: '/pages/budget/budget' });
  },

  goAssistant() {
    nav.navigateTo({ url: '/pages/assistant/assistant' });
  },

  goAbout() {
    nav.navigateTo({ url: '/pages/about/about' });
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
