// Voyage 自定义底部导航：首页 / 行程 / 发现 / 我的
// 1) 页面在 onShow 里通过 utils/tabbar.js 或 this.getTabBar().setData({ selected: N }) 同步高亮；
// 2) 页面弹出 Bottom Sheet / Modal 时统一调用 bar.setHidden(true)（或 utils/tabbar.setTabBarHidden），
//    兼容历史 joinOpen 字段避免过渡期调用方中断。
const nav = require('../utils/nav');

Component({
  data: {
    selected: 0,
    hidden: false,
    joinOpen: false,
    list: [
      { pagePath: '/pages/index/index', text: '首页', iconOff: 'icon-tab-home-off', iconOn: 'icon-tab-home-on' },
      { pagePath: '/pages/trips/trips', text: '行程', iconOff: 'icon-tab-bag-off', iconOn: 'icon-tab-bag-on' },
      { pagePath: '/pages/favorites/favorites', text: '发现', iconOff: 'icon-tab-star-off', iconOn: 'icon-tab-star-on' },
      { pagePath: '/pages/profile/profile', text: '我的', iconOff: 'icon-tab-user-off', iconOn: 'icon-tab-user-on' }
    ]
  },
  lifetimes: {
    attached() {
      const pages = getCurrentPages();
      const current = pages[pages.length - 1];
      if (!current) return;
      const route = '/' + current.route;
      const index = this.data.list.findIndex(item => item.pagePath === route);
      if (index >= 0) this.setData({ selected: index });
    }
  },
  methods: {
    setHidden(hidden) {
      const next = !!hidden;
      if (this.data.hidden === next && this.data.joinOpen === next) return;
      this.setData({ hidden: next, joinOpen: next });
    },
    switchTab(e) {
      const { path, index } = e.currentTarget.dataset;
      if (index === this.data.selected) return;
      nav.switchTab({ url: path });
    }
  }
});
