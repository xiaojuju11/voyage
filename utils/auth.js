// 登录态管理 —— 全组共用（Owner: zxj，其他人只读不改）
// 逻辑：本地 token 还在 → 直接用；否则 wx.login 拿 code → 后端换 token
// 四个队友的页面需要登录态时，只需 `const auth = require('../../utils/auth')`

const api = require('./api');

const TOKEN_KEY = 'voyage_token';
const USER_KEY = 'voyage_user';

function getToken() {
  return wx.getStorageSync(TOKEN_KEY) || '';
}

function getUser() {
  return wx.getStorageSync(USER_KEY) || null;
}

function isLoggedIn() {
  return !!getToken();
}

function clear() {
  try {
    wx.removeStorageSync(TOKEN_KEY);
    wx.removeStorageSync(USER_KEY);
  } catch (e) {}
}

let inFlightLogin = null;

// 静默登录：并发调用共享同一个 Promise，避免冷启动多页并发重复 wx.login
function login(options) {
  const force = !!(options && options.force);
  if (!force && isLoggedIn()) {
    return Promise.resolve({ token: getToken(), user: getUser(), cached: true });
  }
  if (inFlightLogin) return inFlightLogin;

  if (force) {
    try { wx.removeStorageSync(TOKEN_KEY); } catch (e) {}
  }

  inFlightLogin = (async () => {
    const code = await new Promise((resolve, reject) => {
      wx.login({
        success: res => (res.code ? resolve(res.code) : reject(new Error('wx.login 未返回 code'))),
        fail: err => {
          // wx.login 失败时通常只给 errMsg，页面和启动日志统一读取 Error.message。
          const reason = err && (err.errMsg || err.message);
          reject(new Error(api.USE_LOCAL && reason
            ? '微信登录失败（' + reason + '）'
            : '微信登录失败，请稍后重试'));
        }
      });
    });

    const data = await api.post('/auth/login', { code }, { skipAuth: true });
    wx.setStorageSync(TOKEN_KEY, data.token);
    wx.setStorageSync(USER_KEY, data.user);
    const app = getApp();
    if (app && app.globalData) {
      app.globalData.token = data.token;
      app.globalData.userInfo = data.user;
      if (typeof app.userInfoReadyCallback === 'function') {
        try { app.userInfoReadyCallback(data.user); } catch (e) {}
      }
    }
    return { token: data.token, user: data.user, cached: false, mockMode: data.mockMode };
  })().finally(() => {
    inFlightLogin = null;
  });

  return inFlightLogin;
}

// 退出登录
function logout() {
  clear();
  if (typeof api.clearCache === 'function') api.clearCache();
  const app = getApp();
  if (app && app.globalData) {
    app.globalData.token = null;
    app.globalData.userInfo = null;
  }
}

api.registerAuth(login);

module.exports = {
  getToken, getUser, isLoggedIn, login, logout, clear, TOKEN_KEY, USER_KEY
};
