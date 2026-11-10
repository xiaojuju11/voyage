// 页面负责人：成员4 —— 我的（登录、收藏、我的行程）
const api = require('../../utils/api');

Page({
  data: {
    userInfo: null,
    isLogin: false
  },

  onShow() {
    const app = getApp();
    this.setData({ userInfo: app.globalData.userInfo, isLogin: !!app.globalData.userInfo });
  },

  // TODO 成员4：实现微信登录（wx.login 换后端 token），保存到 app.globalData.userInfo
  login() {
    wx.showToast({ title: '登录待实现', icon: 'none' });
  }
});
