// 路线与地图 s07 —— Owner: ljy
// 从当日计划进入时带上起终点、耗时与坐标；无参进入时用默认示例（贵阳北站 → 甲秀楼）。
// 驾车/步行切换与 D1/D2 共用同一套分段控件规范。

const model = require('./model.js');

Page({
  data: {
    mode: 'car',
    segs: model.MODES,
    from: model.DEFAULT_ROUTE.from,
    to: model.DEFAULT_ROUTE.to,
    active: { duration: model.DEFAULT_ROUTE.duration, distance: model.DEFAULT_ROUTE.distance },
    paths: model.buildPaths(model.DEFAULT_ROUTE)
  },

  onLoad(options) {
    const parsed = model.parseQuery(options);
    this.target = parsed.target;

    this.setData({
      from: parsed.from,
      to: parsed.to,
      paths: parsed.paths,
      active: parsed.paths[this.data.mode]
    });
    wx.setNavigationBarTitle({ title: '路线查询' });
  },

  onMode(e) {
    const key = e.currentTarget.dataset.key;
    if (key === this.data.mode) return;
    this.setData({ mode: key, active: this.data.paths[key] });
  },

  // 唤起微信内置地图；坐标为行程里最后一个时间轴项（无坐标时用示例点）
  openNavigation() {
    const target = this.target || {};
    const latitude = Number(target.lat) || model.DEFAULT_ROUTE.lat;
    const longitude = Number(target.lng) || model.DEFAULT_ROUTE.lng;

    wx.openLocation({
      latitude,
      longitude,
      name: target.name || this.data.to,
      address: target.address || model.DEFAULT_ROUTE.address,
      scale: 18,
      fail: () => {
        wx.showToast({ title: '未获取到地图权限，请在真机预览', icon: 'none' });
      }
    });
  }
});
