const join = require('./join');
const model = require('./model');
const local = require('./local');
const api = require('../../utils/api');
const nav = require('../../utils/nav');
const THEME = require('../../utils/theme');
const { syncTabBar } = require('../../utils/tabbar');
const { postSourceMeta } = require('../../utils/post');

module.exports = () => ({
  data: {
    ...join.initial(),
    panel: 'guides',
    feedItems: [],
    feedType: 'all', // all | post | guide
    guideQuery: '',
    guides: [],
    guideCities: [],
    guideCity: '',
    guidesLoading: false,
    guidesError: '',
    likingKey: '',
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
      this.setData({ panel: 'discover' });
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
      else if (entry && entry.query) this.setData({ panel: 'discover' });
    }
    if (state && state.postsDirty) {
      state.postsDirty = false;
      this.guidesLoaded = false;
    }
    if (this.data.panel === 'guides' && !this.guidesLoaded) this.loadGuides(this.data.guideCity);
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
    const rawCity = city !== undefined ? city : (this.data.guideCity || '');
    // bind:action 会把事件对象传进来，非字符串一律当「全部」，避免把 [object Object] 发给后端
    const targetCity = typeof rawCity === 'string' ? rawCity.trim() : '';
    const q = (this.data.guideQuery || '').trim();
    const feedType = this.data.feedType || 'all';
    const request = {};
    this.guidesRequest = request;
    this.setData({ guidesLoading: !this.data.feedItems.length, guidesError: '', guideCity: targetCity });
    try {
      const [postRes, guideRes] = await Promise.all([
        feedType === 'guide'
          ? Promise.resolve({ list: [], cities: [] })
          : api.posts.list({ city: targetCity || undefined, q: q || undefined, limit: 30 }).catch(err => ({ list: [], cities: [], error: err })),
        feedType === 'post'
          ? Promise.resolve({ list: [], cities: [] })
          : api.guides.list({ city: targetCity || undefined, limit: 30 }).catch(err => ({ list: [], cities: [], error: err }))
      ]);
      if (this.unloaded || this.guidesRequest !== request) return;
      this.guidesLoaded = true;

      // 请求失败时不要伪装成「没有内容」，直接把真实原因显示出来
      const failed = postRes.error || guideRes.error;
      if (failed && !(postRes.list || []).length && !(guideRes.list || []).length) {
        this.setData({ guidesLoading: false, guidesError: (failed && failed.message) || '内容读取失败' });
        return;
      }

      const postList = ((postRes && postRes.list) || []).map(p => {
        const source = postSourceMeta(p);
        return {
          ...p,
          key: 'post-' + p.id,
          type: 'post',
          author_avatar: p.author_avatar ? api.resolveUrl(p.author_avatar) : '',
          cover: p.cover ? api.resolveUrl(p.cover) : '',
          source_kind: source.kind,
          source_label: source.label,
          linked_trip_title: p.trip_id && p.trip_title ? p.trip_title : ''
        };
      });
      const guideList = ((guideRes && guideRes.list) || [])
        .filter(g => !q || (g.title || '').includes(q) || (g.city || '').includes(q) || (g.summary || '').includes(q))
        .map(g => ({
          ...g,
          key: 'guide-' + g.id,
          type: 'guide',
          author_avatar: g.author_avatar ? api.resolveUrl(g.author_avatar) : '',
          cover: g.cover ? api.resolveUrl(g.cover) : '/images/trips/img/hero_city.jpg'
        }));

      const citySet = new Set([
        ...((postRes && postRes.cities) || []),
        ...((guideRes && guideRes.cities) || [])
      ]);
      const feedItems = postList.concat(guideList);

      this.setData({
        feedItems,
        guides: guideList,
        guideCities: [...citySet],
        guidesLoading: false,
        guidesError: ''
      });
    } catch (err) {
      if (this.unloaded || this.guidesRequest !== request) return;
      this.setData({ guidesLoading: false, guidesError: (err && err.message) || '内容读取失败' });
    }
  },

  setGuideQuery(e) {
    this.setData({ guideQuery: e.detail.value });
  },

  // 空状态/错误卡的「重新加载」：忽略组件事件对象，按当前城市重新拉一次
  reloadGuides() {
    this.guidesLoaded = false;
    this.loadGuides(this.data.guideCity);
  },

  searchGuides() {
    this.loadGuides(this.data.guideCity);
  },

  setFeedType(e) {
    const t = e.currentTarget.dataset.type || 'all';
    if (t === this.data.feedType) return;
    this.setData({ feedType: t }, () => this.loadGuides(this.data.guideCity));
  },

  filterGuideCity(event) {
    const city = event.currentTarget.dataset.city || '';
    if (city === this.data.guideCity && this.guidesLoaded) return;
    this.loadGuides(city);
  },

  openCompose() {
    nav.navigateTo({
      url: '/subpages/post-edit/post-edit' + (this.data.guideCity ? '?city=' + encodeURIComponent(this.data.guideCity) : '')
    });
  },

  openGuide(event) {
    const id = event.currentTarget.dataset.id;
    const type = event.currentTarget.dataset.type || 'guide';
    if (!id) return;
    if (type === 'post') {
      nav.navigateTo({ url: '/subpages/post-detail/post-detail?id=' + encodeURIComponent(id) });
    } else {
      nav.navigateTo({ url: '/subpages/guide-detail/guide-detail?id=' + encodeURIComponent(id) });
    }
  },

  // 从好去处卡片直达关联行程：公开行程进攻略详情，本人私有行程进行程详情
  openLinkedTrip(event) {
    const key = event.currentTarget.dataset.key;
    const item = (this.data.feedItems || []).find(x => x.key === key);
    if (!item || !item.trip_id) return;
    if (item.trip_is_public) {
      nav.navigateTo({ url: '/subpages/guide-detail/guide-detail?id=' + encodeURIComponent(item.trip_id) });
    } else {
      nav.navigateTo({ url: '/subpages/trip-detail/trip-detail?tripId=' + encodeURIComponent(item.trip_id) });
    }
  },

  async toggleGuideLike(event) {
    const id = event.currentTarget.dataset.id;
    const type = event.currentTarget.dataset.type || 'guide';
    const key = type + '-' + id;
    if (!id || this.data.likingKey) return;
    try {
      const auth = require('../../utils/auth');
      if (!auth.getToken()) await auth.login();
      this.setData({ likingKey: key });
      const res = type === 'post' ? await api.posts.like(id) : await api.guides.like(id);
      const feedItems = this.data.feedItems.map(g => (
        g.key === key
          ? { ...g, liked_by_me: !!res.liked, like_count: Number(res.like_count || 0) }
          : g
      ));
      this.setData({ feedItems, likingKey: '' });
    } catch (err) {
      this.setData({ likingKey: '' });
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
