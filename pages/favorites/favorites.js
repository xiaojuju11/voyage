const model = require('./model');
const local = require('./local');
const api = require('../../utils/api');
const nav = require('../../utils/nav');
const THEME = require('../../utils/theme');

Page({
  data: {
    spots: [],
    loading: true,
    loadError: '',
    offline: false,
    busyId: '',
    searchAvailable: false,
    checkingSearch: true,
    keyword: '',
    city: '',
    discoveryTitle: '',
    discoveryLoading: false,
    discoveryError: '',
    discoverySpots: [],
    cities: [],
    selectedCity: '',
    highlights: [],
    remainingPlaces: 0,
    libraryOffline: false,
    importing: false
  },

  onLoad() {
    const cached = local.readFavoritesCache();
    if (cached.length) {
      this._lastFavSig = JSON.stringify(cached);
      this.setData({ spots: cached, loading: false });
    }
  },

  onShow() {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ selected: 2 });
    }
    this.loadFavorites();
    const state = getApp().globalData;
    if (state.openDiscovery || !this.initialBrowse) {
      this.initialBrowse = true;
      state.openDiscovery = false;
      this.browseSpots();
    }
    if (!this.searchChecked) this.checkSearch();
  },

  onHide() {},

  onUnload() {
    this.unloaded = true;
  },

  async loadFavorites() {
    const request = {};
    this.favoritesRequest = request;
    if (!this.data.spots.length) {
      this.setData({ loading: true, loadError: '' });
    } else if (this.data.loadError) {
      this.setData({ loadError: '' });
    }
    try {
      const { spots, offline } = await model.getFavorites();
      if (!this.unloaded && this.favoritesRequest === request) {
        const sig = JSON.stringify(spots);
        if (sig !== this._lastFavSig || offline !== this.data.offline || this.data.loading || this.data.loadError) {
          this._lastFavSig = sig;
          this.setData({ spots, offline, loading: false, loadError: '' });
        }
      }
    } catch (error) {
      if (!this.unloaded && this.favoritesRequest === request) {
        this.setData({ loadError: this.data.spots.length ? '' : '收藏读取失败，请重试', loading: false });
      }
    }
  },

  async checkSearch() {
    const request = {};
    this.configRequest = request;
    let configured = false;
    try {
      configured = (await api.amap.config()).configured === true;
      this.searchChecked = true;
    } catch (error) {
      // 地点库和收藏读取不依赖高德代理。
    }
    if (this.unloaded || this.configRequest !== request) return;

    this.setData({ searchAvailable: configured, checkingSearch: false });
  },

  setKeyword(event) {
    this.setData({ keyword: event.detail.value });
  },

  setCity(event) {
    this.setData({ city: event.detail.value });
  },

  searchPlaces() {
    const keyword = this.data.keyword.trim();
    if (!keyword) return this.browseSpots();
    if (!this.data.searchAvailable) return this.loadDiscovery('搜索结果', () => model.listSpots(keyword));
    const city = this.data.city.trim();
    this.loadDiscovery('搜索结果', async () => {
      const spots = await model.searchPlaces(keyword, city || undefined);
      return { spots, offline: false };
    });
  },

  browseSpots() {
    this.setData({ keyword: '' });
    return this.loadDiscovery('地点库', model.listSpots);
  },

  // 把当前城市的景点批量补进地点库，补完直接展示结果
  importCitySpots() {
    if (this.data.importing) return;
    const city = (this.data.city || '').trim();
    if (!city) {
      wx.showToast({ title: '先在上方填写目标城市名称', icon: 'none' });
      return;
    }

    this.setData({ importing: true });
    api.spots.importCity({ city, keyword: (this.data.keyword || '景点').trim() || '景点' })
      .then((res) => {
        const added = (res && res.added) || 0;
        const scanned = (res && res.scanned) || 0;
        wx.showToast({
          title: added ? '已补充 ' + added + ' 个地点' : '本城景点已在库中（扫描 ' + scanned + ' 条）',
          icon: 'none'
        });
        this.setData({ importing: false });
        if (added) this.browseSpots();
      })
      .catch((err) => {
        this.setData({ importing: false });
        wx.showToast({ title: (err && err.message) || '补充失败，请检查地图服务', icon: 'none' });
      });
  },

  async loadDiscovery(title, load) {
    const request = {};
    this.discoveryRequest = request;
    this.setData({
      cities: [], remainingPlaces: 0, selectedCity: '', highlights: [], libraryOffline: false,
      discoveryTitle: title,
      discoveryLoading: true,
      discoveryError: '',
      discoverySpots: []
    });
    try {
      const { spots, offline } = await load();
      if (this.unloaded || this.discoveryRequest !== request) return;
      this.results = spots;
      this.setData({
        cities: [...new Set(spots.map(s => s.city).filter(Boolean))],
        libraryOffline: offline,
        ...this.filteredPlaces(''),
        discoveryError: offline && !spots.length ? '地点库暂不可用，请连接后端后重试' : '',
        discoveryLoading: false
      });
    } catch (error) {
      if (this.unloaded || this.discoveryRequest !== request) return;
      this.setData({ discoveryError: '地点搜索失败，请重试或浏览地点库', discoveryLoading: false });
    }
  },

  filteredPlaces(city, expanded = false) {
    const rows = (this.results || []).filter(s => !city || s.city === city);
    const photos = rows.filter(s => s.image).slice(0, 6);
    const highlights = photos.length >= 2 ? photos : [];
    const list = rows.filter(s => !highlights.includes(s));
    const discoverySpots = expanded || this.data.discoveryTitle === '搜索结果' ? list : list.slice(0, 3);
    return { selectedCity: city, highlights, discoverySpots, remainingPlaces: list.length - discoverySpots.length };
  },

  expandPlaces() {
    this.setData(this.filteredPlaces(this.data.selectedCity, true));
  },

  filterCity(event) {
    this.setData(this.filteredPlaces(event.currentTarget.dataset.city || ''));
  },

  closeDiscovery() {
    this.discoveryRequest = null;
    this.setData({ discoveryTitle: '', discoverySpots: [], discoveryLoading: false, discoveryError: '' });
  },

  openSpot(event) {
    const { id, source, name } = event.currentTarget.dataset;
    if (!id) return;
    nav.navigateTo({
      url: '/subpages/spot-detail/spot-detail?id=' + encodeURIComponent(id) +
        '&source=' + encodeURIComponent(source) + '&name=' + encodeURIComponent(name)
    });
  },

  removeFavorite(event) {
    if (this.data.busyId) return;
    const favoriteId = event.currentTarget.dataset.id;
    const spot = this.data.spots.find(item => item.favoriteId === favoriteId);
    if (!spot) return;
    this.setData({ busyId: favoriteId });
    wx.showModal({
      title: '取消收藏？',
      content: '取消后，可在地点详情中重新收藏。',
      confirmText: '取消收藏',
      confirmColor: THEME.INK_GREEN,
      success: async result => {
        try {
          if (!result.confirm) return;
          await model.setFavorite(spot, false, favoriteId);
          await this.loadFavorites();
          wx.showToast({
            title: '已取消收藏',
            icon: 'none'
          });
        } catch (error) {
          wx.showToast({ title: error.message || '取消收藏失败，请重试', icon: 'none' });
        } finally {
          if (!this.unloaded) this.setData({ busyId: '' });
        }
      },
      fail: () => this.setData({ busyId: '' })
    });
  }
});
