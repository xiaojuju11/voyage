// Voyage 自定义底部导航：首页 / 行程 / 收藏 / 我的
// 页面在 onShow 里通过 this.getTabBar().setData({ selected: N }) 同步高亮。
const nav = require('../utils/nav');

Component({
  data: {
    selected: 0,
    list: [
      {
        pagePath: '/pages/index/index', text: '首页',
        iconOff: '/images/tabbar/home_off.png', iconOn: '/images/tabbar/home_on.png'
      },
      {
        pagePath: '/pages/trips/trips', text: '行程',
        iconOff: '/images/tabbar/bag_off.png', iconOn: '/images/tabbar/bag_on.png'
      },
      {
        pagePath: '/pages/favorites/favorites', text: '收藏',
        iconOff: '/images/tabbar/star_off.png', iconOn: '/images/tabbar/star_on.png'
      },
      {
        pagePath: '/pages/profile/profile', text: '我的',
        iconOff: '/images/tabbar/user_off.png', iconOn: '/images/tabbar/user_on.png'
      }
    ]
  },
  lifetimes: {
    attached() {
      // 用当前页面路径兜底一次，避免首屏高亮错位
      const pages = getCurrentPages();
      const current = pages[pages.length - 1];
      if (!current) return;
      const route = '/' + current.route;
      const index = this.data.list.findIndex(item => item.pagePath === route);
      if (index >= 0) this.setData({ selected: index });
    }
  },
  methods: {
    switchTab(e) {
      const { path, index } = e.currentTarget.dataset;
      if (index === this.data.selected) return;
      nav.switchTab({ url: path });
    }
  }
});
