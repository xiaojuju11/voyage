// 全局入口。globalData 用来放跨页面共享的数据，例如登录用户信息。
App({
  globalData: {
    userInfo: null
  },

  onLaunch() {
    // TODO 成员4（我的/登录）：在这里做登录态检查（wx.checkSession、请求后端换 token）
  }
});
