// 我的 s15 —— Owner: zxj（2026-12-01 从 csh 接手）
// 用户资料优先走 api.auth.profile() 实时接口，失败回落本地登录缓存；
// 清缓存只清临时文件与 cache 前缀 key，保留登录态与已保存的业务数据。

const api = require('../../utils/api.js');
const auth = require('../../utils/auth.js');
const nav = require('../../utils/nav.js');
const { syncTabBar, setTabBarHidden } = require('../../utils/tabbar.js');

// 只清临时缓存前缀，不动 token / user 与各模块业务数据。
function isTransientKey(key) {
  return /^voyage\..*\.cache(?:\.|$)/.test(key);
}

function guessImageMime(filePath) {
  const lower = String(filePath || '').toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  return 'image/jpeg';
}

function compressImage(filePath, quality) {
  return new Promise(resolve => {
    if (typeof wx.compressImage !== 'function') return resolve(filePath);
    wx.compressImage({
      src: filePath,
      quality,
      success: res => resolve((res && res.tempFilePath) || filePath),
      fail: () => resolve(filePath)
    });
  });
}

function readFileBase64(filePath) {
  return new Promise((resolve, reject) => {
    const fs = typeof wx.getFileSystemManager === 'function' ? wx.getFileSystemManager() : null;
    if (!fs) return reject(new Error('当前环境不支持读取图片文件'));
    fs.readFile({
      filePath,
      encoding: 'base64',
      success: res => resolve((res && res.data) || ''),
      fail: () => reject(new Error('读取头像文件失败，请重试'))
    });
  });
}

async function readAvatarDataUrl(filePath) {
  const MAX_BYTES = 590 * 1024;
  let target = await compressImage(filePath, 72);
  let b64 = await readFileBase64(target);
  let bytes = Math.floor(b64.length * 3 / 4);
  if (bytes > MAX_BYTES) {
    target = await compressImage(target, 42);
    b64 = await readFileBase64(target);
    bytes = Math.floor(b64.length * 3 / 4);
  }
  if (bytes > MAX_BYTES) throw new Error('图片太大，请换一张小一点的图片');
  return 'data:' + guessImageMime(target) + ';base64,' + b64;
}

Page({
  data: {
    nickname: '旅行者',
    avatarUrl: '',
    avatarText: '旅',
    userStatus: '暂未登录',
    tripCount: null,
    favCount: null,
    editVisible: false,
    nickInput: '',
    draftAvatar: '',
    draftAvatarText: '旅',
    avatarChanged: false,
    avatarCleared: false,
    savingNick: false,
    clearVisible: false,
    clearing: false
  },

  onLoad() {
    const cachedUser = auth.getUser();
    const u = cachedUser || {};
    const nickname = u.nickname || '旅行者';
    this.setData({
      nickname,
      avatarUrl: api.resolveUrl(u.avatar),
      avatarText: nickname.slice(0, 1),
      userStatus: auth.getToken() ? '微信已登录' : '暂未登录'
    });
  },

  onShow() {
    syncTabBar(this, 3, this.data.editVisible || this.data.clearVisible);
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
        avatarUrl: api.resolveUrl(u.avatar),
        avatarText: nickname.slice(0, 1),
        userStatus: auth.getToken() ? '微信已登录' : '暂未登录'
      };
      if (Array.isArray(trips)) patch.tripCount = trips.length;
      if (favs && typeof favs.total === 'number') patch.favCount = favs.total;
      const cur = this.data;
      const changed = Object.keys(patch).some(k => cur[k] !== patch[k]);
      if (changed) this.setData(patch);
    } catch (e) {
      this.applyUser(auth.getUser());
    }
  },

  applyUser(user) {
    const u = user || {};
    const nickname = u.nickname || '旅行者';
    this.setData({
      nickname,
      avatarUrl: api.resolveUrl(u.avatar),
      avatarText: nickname.slice(0, 1),
      userStatus: auth.getToken() ? '微信已登录' : '暂未登录'
    });
  },

  onHide() {
    this.closeClear();
    this.closeEditProfile();
    setTabBarHidden(this, false);
  },

  onUnload() {
    setTabBarHidden(this, false);
  },

  openEditProfile() {
    if (!auth.getToken()) {
      wx.showToast({ title: '请先登录后再修改资料', icon: 'none' });
      return;
    }
    this.setTabBarCovered(true);
    this.setData({
      editVisible: true,
      nickInput: this.data.nickname || '',
      draftAvatar: this.data.avatarUrl || '',
      draftAvatarText: (this.data.nickname || '旅').slice(0, 1),
      avatarChanged: false,
      avatarCleared: false
    });
  },

  closeEditProfile() {
    if (this.data.savingNick || !this.data.editVisible) return;
    this.setData({ editVisible: false, avatarChanged: false, avatarCleared: false });
    this.setTabBarCovered(false);
  },

  onChooseAvatar(e) {
    const url = e && e.detail && e.detail.avatarUrl;
    if (!url) return;
    this.setData({ draftAvatar: url, avatarChanged: true, avatarCleared: false });
  },

  clearAvatar() {
    if (this.data.savingNick) return;
    this.setData({ draftAvatar: '', avatarChanged: true, avatarCleared: true });
  },

  draftAvatarFailed() {
    this.setData({ draftAvatar: '' });
  },

  onNickInput(e) {
    const val = e.detail.value || '';
    this.setData({ nickInput: val, draftAvatarText: (val.trim() || '旅').slice(0, 1) });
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
      let updated = null;
      if (this.data.avatarChanged && !this.data.avatarCleared && this.data.draftAvatar) {
        const dataUrl = await readAvatarDataUrl(this.data.draftAvatar);
        updated = await api.auth.uploadAvatar(dataUrl);
      }
      const patch = {};
      if (nickname !== this.data.nickname || !updated) patch.nickname = nickname;
      if (this.data.avatarChanged && this.data.avatarCleared) patch.avatar = '';
      if (Object.keys(patch).length) {
        updated = await api.auth.updateProfile(patch);
      }
      const prev = auth.getUser() || {};
      const merged = Object.assign({}, prev, updated || { nickname });
      try { wx.setStorageSync(auth.USER_KEY, merged); } catch (e) {}
      const app = getApp();
      if (app && app.globalData) app.globalData.userInfo = merged;
      this.applyUser(merged);
      this.setData({ editVisible: false, savingNick: false, avatarChanged: false, avatarCleared: false });
      this.setTabBarCovered(false);
      wx.showToast({ title: '资料已更新', icon: 'success' });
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
    getApp().globalData.discoveryEntry = { panel: 'saved' };
    nav.switchTab({ url: '/pages/favorites/favorites' });
  },

  goBudget() {
    nav.navigateTo({ url: '/subpages/budget/budget' });
  },

  goAssistant() {
    nav.navigateTo({ url: '/subpages/assistant/assistant' });
  },

  goAbout() {
    nav.navigateTo({ url: '/subpages/about/about' });
  },

  openClear() {
    this.setTabBarCovered(true);
    this.setData({ clearVisible: true });
  },

  setTabBarCovered(covered) {
    setTabBarHidden(this, covered);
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
      // 1) 清空内存接口缓存与 cache 前缀的临时 key（保留登录态与业务数据）
      api.clearCache(true);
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
