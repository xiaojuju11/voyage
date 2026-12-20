const join = require('./join');
const model = require('./model');
const local = require('./local');
const api = require('../../utils/api');
const nav = require('../../utils/nav');
const THEME = require('../../utils/theme');
const { syncTabBar } = require('../../utils/tabbar');

module.exports = () => ({
  data: {
    ...join.initial(),
    panel: 'discover',
    guides: [],
    guideCities: [],
    guideCity: '',
    guidesLoading: false,
    guidesError: '',
    likingGuideId: null,
    notice: '',
    searched: '',
    spots: [],
    loading: true,
    loadError: '',
    offline: false,
    busyId: '',
    searchAvailable: false,
    checkingSearch: true,
    keyword: '',
    discoveryTitle: '',
    discoveryLoading: false,
    discoveryError: '',
    discoverySpots: [],
    cities: [],
    selectedCity: '',
    highlights: [],
    remainingPlaces: 0,
    libraryOffline: false
  },

  ...join.methods,

  onLoad(options = {}) {
    if (options.tripId) {
      this.joinTarget = { tripId: options.tripId, dayId: options.dayId };
      this.initialQuery = decodeURIComponent(options.city || '');
      this.inTrip = true;
    }
    const cached = local.readFavoritesCache();
    if (cached.length) {
      this._lastFavSig = JSON.stringify(cached);
      this.setData({ spots: cached, loading: false });
    }
  },

  onShow() {
    syncTabBar(this, 2, this.data.joinVisible);
    this.loadFavorites();
    const state = getApp().globalData;
    if (!this.searchChecked) this.configReady = this.checkSearch();
    // 从详情进入的选点页不读写底部「发现」的筛选条件。
    const entry = !this.inTrip && state.discoveryEntry;
    if (entry) state.discoveryEntry = null;
    if (!this.initialBrowse || entry) {
      this.initialBrowse = true;
      if (!this.inTrip) this.joinTarget = null;
      const keyword = this.initialQuery || (entry && entry.query) || '';
      if (keyword) {
        this.setData({ keyword });
        this.searchPlaces();
      } else {
        this.browseSpots();
      }
      if (entry && entry.panel === 'saved') this.setData({ panel: 'saved' });
    }
    if (this.data.panel === 'guides') this.loadGuides(this.data.guideCity);
    if (this.resumeJoin) {
      this.resumeJoin = false;
      this.openJoin();
    }
  },

  onHide() { this.closeJoin(); },

  onUnload() {
    this.unloaded = true;
    this.joinRequest = null;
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

  selectPanel(event) {
    const panel = event.currentTarget.dataset.panel;
    this.setData({ panel });
    if (panel === 'guides' && !this.guidesLoaded) this.loadGuides(this.data.guideCity);
  },

  async loadGuides(city) {
    const targetCity = city !== undefined ? city : (this.data.guideCity || '');
    const request = {};
    this.guidesRequest = request;
    this.setData({ guidesLoading: !this.data.guides.length, guidesError: '', guideCity: targetCity });
    try {
      const res = await api.guides.list({ city: targetCity || undefined, limit: 30 });
      if (this.unloaded || this.guidesRequest !== request) return;
      this.guidesLoaded = true;
      const list = ((res && res.list) || []).map(g => ({
        ...g,
        author_avatar: g.author_avatar ? api.resolveUrl(g.author_avatar) : '',
        cover: g.cover || '/images/trips/img/hero_city.jpg'
      }));
      this.setData({
        guides: list,
        guideCities: (res && res.cities) || this.data.guideCities,
        guidesLoading: false,
        guidesError: ''
      });
    } catch (err) {
      if (this.unloaded || this.guidesRequest !== request) return;
      this.setData({ guidesLoading: false, guidesError: (err && err.message) || '攻略读取失败' });
    }
  },

  filterGuideCity(event) {
    const city = event.currentTarget.dataset.city || '';
    if (city === this.data.guideCity && this.guidesLoaded) return;
    this.loadGuides(city);
  },

  openGuide(event) {
    const id = event.currentTarget.dataset.id;
    if (!id) return;
    nav.navigateTo({ url: '/subpages/guide-detail/guide-detail?id=' + encodeURIComponent(id) });
  },

  async toggleGuideLike(event) {
    const id = event.currentTarget.dataset.id;
    if (!id || this.data.likingGuideId) return;
    try {
      const auth = require('../../utils/auth');
      if (!auth.getToken()) await auth.login();
      this.setData({ likingGuideId: id });
      const res = await api.guides.like(id);
      const guides = this.data.guides.map(g => (
        String(g.id) === String(id)
          ? { ...g, liked_by_me: !!res.liked, like_count: Number(res.like_count || 0) }
          : g
      ));
      this.setData({ guides, likingGuideId: null });
    } catch (err) {
      this.setData({ likingGuideId: null });
      wx.showToast({ title: (err && err.message) || '点赞失败', icon: 'none' });
    }
  },

  searchPlaces() {
    const keyword = this.data.keyword.trim();
    if (!keyword) return this.browseSpots();
    this.setData({ panel: 'discover', searched: keyword });
    return this.loadDiscovery('搜索结果', async () => {
      if (this.configReady) await this.configReady;
      return model.discover(keyword, this.data.searchAvailable);
    });
  },

  browseSpots() {
    this.setData({ keyword: '', searched: '', panel: 'discover' });
    return this.loadDiscovery('地点库', model.listSpots);
  },

  joinPlace(event) {
    const { group, index } = event.currentTarget.dataset;
    const spot = this.data[group] && this.data[group][index];
    if (!spot || this.data.joinLoading || this.data.submitting) return;
    this.pendingSpot = spot;
    return this.openJoin();
  },

  photoError(event) {
    const { group, index, id } = event.currentTarget.dataset;
    const row = this.data[group] && this.data[group][index];
    if (row && row.id === id) this.setData({ [group + '[' + index + '].image']: '' });
  },

  async loadDiscovery(title, load) {
    const request = {};
    this.results = [];
    this.discoveryRequest = request;
    this.setData({
      cities: [], remainingPlaces: 0, selectedCity: '', highlights: [], libraryOffline: false,
      discoveryTitle: title, notice: '',
      discoveryLoading: true,
      discoveryError: '',
      discoverySpots: []
    });
    try {
      const { spots, offline, notice } = await load();
      if (this.unloaded || this.discoveryRequest !== request) return;
      this.results = spots;
      this.setData({
        cities: [...new Set(spots.map(s => s.city).filter(Boolean))],
        libraryOffline: offline,
        notice: notice || '',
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
    const highlights = this.data.discoveryTitle === '地点库' && photos.length >= 2 ? photos : [];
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

  openSpot(event) {
    const { group, index } = event.currentTarget.dataset;
    const spot = this.data[group] && this.data[group][index];
    if (!spot || !spot.id) return;
    const { id, source, name } = spot;
    model.rememberSpot(spot);
    const target = this.joinTarget;
    const targetQuery = target ? '&tripId=' + encodeURIComponent(target.tripId) +
      '&dayId=' + encodeURIComponent(target.dayId || '') : '';
    nav.navigateTo({
      url: '/subpages/spot-detail/spot-detail?id=' + encodeURIComponent(id) +
        '&source=' + encodeURIComponent(source) + '&name=' + encodeURIComponent(name) + targetQuery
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
      confirmColor: THEME.BRAND,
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
