// 页面负责人：成员2 —— 攻略（攻略列表 + 攻略详情 pages/guide/detail）
const api = require('../../utils/api');

Page({
  data: {
    guides: [],
    loading: false
  },

  onLoad() {
    this.loadGuides();
  },

  loadGuides() {
    // TODO 后端接口定好后换成真实路径，例如 api.get('/guides')
    this.setData({ guides: [] });
  }
});
