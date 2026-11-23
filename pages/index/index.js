// 首页 —— 空白页，仅同步底部导航栏选中态
Page({
  onShow() {
    if (typeof this.getTabBar === "function" && this.getTabBar()) {
      this.getTabBar().setData({ selected: 0 });
    }
  }
});
