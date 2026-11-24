// 行程 —— Tab 主页面（Owner: ljy）
// 接口未就绪，列表用本地假数据占位；接口就绪后换成 api.get('/trips')，页面结构不用改。
const TRIPS = [
  {
    id: 'guiyang',
    name: '贵阳两日游',
    startMonth: '11月',
    startDay: '20',
    dateText: '11月20日 – 11月21日',
    duration: '2 天 1 晚',
    meta: '4 个安排 · 1 处住宿',
    status: 'ongoing',
    statusText: '进行中 · 第 2 天',
    cover: '/pages/trips/assets/img/hero_city.jpg'
  },
  {
    id: 'chengdu',
    name: '成都两日游',
    startMonth: '12月',
    startDay: '19',
    dateText: '12月19日 – 12月20日',
    duration: '2 天 1 晚',
    meta: '4 个安排 · 1 处住宿',
    status: 'upcoming',
    statusText: '即将出发',
    cover: '/pages/trips/assets/img/hero_chengdu.jpg'
  }
];

Page({
  data: {
    filter: 'all',
    filters: [
      { key: 'all', label: '全部' },
      { key: 'ongoing', label: '进行中' },
      { key: 'upcoming', label: '即将出发' },
      { key: 'done', label: '已完成' }
    ],
    heroTrip: null,
    listTrips: [],
    filtered: [],
    totalCount: TRIPS.length,
    summary: '共 2 段旅程 · 1 段进行中'
  },

  onLoad() {
    this.applyFilter('all');
  },

  onShow() {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ selected: 1 });
    }
  },

  applyFilter(key) {
    const filtered = key === 'all' ? TRIPS.slice() : TRIPS.filter((trip) => trip.status === key);
    this.setData({
      filter: key,
      filtered,
      heroTrip: filtered.length ? filtered[0] : null,
      listTrips: filtered.length > 1 ? filtered.slice(1) : []
    });
  },

  onFilter(e) {
    const { key } = e.currentTarget.dataset;
    if (key === this.data.filter) return;
    this.applyFilter(key);
  },

  openTrip(e) {
    const { id } = e.currentTarget.dataset;
    wx.navigateTo({ url: `/pages/trip-detail/trip-detail?tripId=${id}` });
  },

  goCreate() {
    wx.navigateTo({ url: '/pages/trip-edit/trip-edit' });
  }
});
