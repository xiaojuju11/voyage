// 路线与地图 s07 —— Owner: ljy
// 从当日计划进入时带上起终点与距离；无参进入时用默认示例（贵阳北站 → 甲秀楼）。
const ICON = '/pages/trips/assets/icons/';

Page({
  data: {
    mode: 'car',
    segs: [
      { key: 'car', label: '驾车', iconOff: ICON + 'car.png', iconOn: ICON + 'car_w.png' },
      { key: 'walk', label: '步行', iconOff: ICON + 'walk.png', iconOn: ICON + 'walk_w.png' }
    ],
    from: '贵阳北站',
    to: '甲秀楼',
    active: { duration: '25 分钟', distance: '10 公里' },
    paths: {
      car: { duration: '25 分钟', distance: '10 公里' },
      walk: { duration: '52 分钟', distance: '3.4 公里' }
    }
  },

  onLoad(options) {
    const params = options || {};
    const from = params.from ? decodeURIComponent(params.from) : '贵阳北站';
    const to = params.to ? decodeURIComponent(params.to) : '甲秀楼';
    const carDuration = params.duration ? decodeURIComponent(params.duration) : '25 分钟';
    const carDistance = params.distance ? decodeURIComponent(params.distance) : '10 公里';

    const paths = {
      car: { duration: carDuration, distance: carDistance },
      walk: { duration: '52 分钟', distance: '3.4 公里' }
    };

    this.setData({
      from,
      to,
      paths,
      active: paths.car
    });
    wx.setNavigationBarTitle({ title: '路线查询' });
  },

  onMode(e) {
    const key = e.currentTarget.dataset.key;
    if (key === this.data.mode) return;
    this.setData({ mode: key, active: this.data.paths[key] });
  },

  openNavigation() {
    // 演示坐标：甲秀楼（贵阳市南明区）
    wx.openLocation({
      latitude: 26.5729,
      longitude: 106.7042,
      name: this.data.to,
      address: '贵阳市南明区翠微巷 8 号',
      scale: 18,
      fail: () => {
        wx.showToast({ title: '未获取到地图权限，请在真机预览', icon: 'none' });
      }
    });
  }
});
