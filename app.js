// 全局入口 —— Voyage 旅行规划
// globalData 放跨页面共享的用户与行程上下文；业务逻辑放 utils/。
// 登录态由 utils/auth.js 统一管理，其他页面不要自己写 wx.login。

const auth = require('./utils/auth');
const backend = require('./utils/backend');

App({
  globalData: {
    userInfo: null,
    token: null,
    currentTripId: null
  },

  onLaunch() {
    if (backend.cloudEnv && typeof wx !== 'undefined' && wx.cloud && typeof wx.cloud.init === 'function') {
      wx.cloud.init({ env: backend.cloudEnv, traceUser: true });
    }
    // 静默登录：有本地 token 直接用，没有则 wx.login 换 token。
    // 失败不阻塞首屏——各页面调用 api 时若未登录会收到明确错误提示。
    auth.login()
      .then(({ token, user }) => {
        this.globalData.token = token;
        this.globalData.userInfo = user;
        if (this.userInfoReadyCallback) this.userInfoReadyCallback(user);
      })
      .catch(err => {
        console.warn('[voyage] 静默登录失败:', err.message);
      });
  }
});
