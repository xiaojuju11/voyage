// 页面负责人：成员3 —— 行程规划（创建行程、按天安排）
const api = require('../../utils/api');

Page({
  data: {
    plans: []
  },

  onShow() {
    // 每次进入行程页都刷新，因为从别的页面回来行程可能变了
    this.loadPlans();
  },

  loadPlans() {
    // TODO 后端接口定好后换成真实路径，例如 api.get('/plans')
    this.setData({ plans: [] });
  }
});
