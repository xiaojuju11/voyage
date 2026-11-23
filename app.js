// 全局入口 —— Voyagr 旅行规划
// globalData 放跨页面共享的用户与行程上下文；业务逻辑放 utils/。
App({
  globalData: {
    userInfo: null,
    token: null,
    currentTripId: null
  },

  onLaunch() {
    // TODO 成员5：登录态检查（wx.checkSession + 换 token）
    // 静态还原阶段不触发网络请求，避免首屏空等。
  }
});
