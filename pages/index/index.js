// 页面负责人：成员1 —— 首页（推荐目的地、搜索入口）
const api = require('../../utils/api');

Page({
  data: {
    banners: [],
    keyword: ''
  },

  onLoad() {
    this.loadBanners();
  },

  loadBanners() {
    // TODO 后端接口定好后换成真实路径，例如 api.get('/destinations/hot')
    this.setData({ banners: [] });
  },

  onSearchInput(event) {
    this.setData({ keyword: event.detail.value });
  }
});
