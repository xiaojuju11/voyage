const api = require('../../utils/api.js');
const auth = require('../../utils/auth.js');
const nav = require('../../utils/nav.js');
const THEME = require('../../utils/theme.js');

function shortTime(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  return s.slice(5, 16).replace('T', ' ');
}

// 识别来自「景点打卡」或「单日结营总结」的帖子（后端分别写入 打卡 / 当日总结 标签）
function postSourceMeta(post) {
  const tags = Array.isArray(post && post.tags) ? post.tags : [];
  const title = String((post && post.title) || '');
  if (tags.indexOf('当日总结') >= 0 || tags.indexOf('结营总结') >= 0 || /结营总结$/.test(title)) {
    const matched = /D(\d+)/i.exec(title);
    return { kind: 'summary', label: matched ? 'D' + matched[1] + ' 总结' : '结营总结' };
  }
  if (tags.indexOf('打卡') >= 0) return { kind: 'checkin', label: '打卡' };
  return { kind: '', label: '' };
}

Page({
  data: {
    post: null,
    loading: true,
    error: '',
    swiperIndex: 0,
    liking: false,
    commentText: '',
    commenting: false
  },

  onLoad(options = {}) {
    this.postId = options.id ? String(options.id) : '';
    this.loadPost();
  },

  async loadPost() {
    if (!this.postId) {
      this.setData({ loading: false, error: '帖子参数缺失' });
      return;
    }
    this.setData({ loading: true, error: '' });
    try {
      const post = await api.posts.get(this.postId);
      post.author_avatar = post.author_avatar ? api.resolveUrl(post.author_avatar) : '';
      post.images = Array.isArray(post.images) ? post.images.map(u => api.resolveUrl(u)).filter(Boolean) : [];
      post.created_label = shortTime(post.created_at);
      const source = postSourceMeta(post);
      post.source_kind = source.kind;
      post.source_label = source.label;
      post.comments = (post.comments || []).map(c => ({
        ...c,
        author_avatar: c.author_avatar ? api.resolveUrl(c.author_avatar) : '',
        created_label: shortTime(c.created_at)
      }));
      this.setData({ post, loading: false, swiperIndex: 0 });
      if (post.title) wx.setNavigationBarTitle({ title: post.title.slice(0, 12) });
    } catch (err) {
      this.setData({ loading: false, error: (err && err.message) || '帖子读取失败' });
    }
  },

  onSwiperChange(e) {
    this.setData({ swiperIndex: Number(e.detail.current) || 0 });
  },

  previewImage(e) {
    const idx = Number(e.currentTarget.dataset.index) || 0;
    const urls = (this.data.post && this.data.post.images) || [];
    if (urls.length) wx.previewImage({ urls, current: urls[idx] || urls[0] });
  },

  openLinkedTrip() {
    const trip = this.data.post && this.data.post.trip;
    if (!trip) return;
    if (trip.is_public) {
      nav.navigateTo({ url: '/subpages/guide-detail/guide-detail?id=' + encodeURIComponent(trip.id) });
    } else {
      nav.navigateTo({ url: '/subpages/trip-detail/trip-detail?tripId=' + encodeURIComponent(trip.id) });
    }
  },

  async onToggleLike() {
    if (this.data.liking || !this.data.post) return;
    try {
      if (!auth.getToken()) await auth.login();
      this.setData({ liking: true });
      const res = await api.posts.like(this.data.post.id);
      const app = getApp();
      if (app && app.globalData) app.globalData.postsDirty = true;
      this.setData({
        'post.liked_by_me': !!res.liked,
        'post.like_count': Number(res.like_count || 0),
        liking: false
      });
    } catch (err) {
      this.setData({ liking: false });
      wx.showToast({ title: (err && err.message) || '操作失败', icon: 'none' });
    }
  },

  onCommentInput(e) {
    this.setData({ commentText: e.detail.value });
  },

  async submitComment() {
    if (this.data.commenting || !this.data.post) return;
    const text = this.data.commentText.trim();
    if (!text) {
      wx.showToast({ title: '先写点评论再发送', icon: 'none' });
      return;
    }
    this.setData({ commenting: true });
    try {
      if (!auth.getToken()) await auth.login();
      const added = await api.posts.comment(this.data.post.id, text);
      added.author_avatar = added.author_avatar ? api.resolveUrl(added.author_avatar) : '';
      added.created_label = shortTime(added.created_at);
      const comments = (this.data.post.comments || []).concat(added);
      this.setData({
        'post.comments': comments,
        'post.comment_count': comments.length,
        commentText: '',
        commenting: false
      });
      wx.showToast({ title: '已评论', icon: 'none' });
    } catch (err) {
      this.setData({ commenting: false });
      wx.showToast({ title: (err && err.message) || '评论失败', icon: 'none' });
    }
  },

  deleteComment(e) {
    const cid = e.currentTarget.dataset.id;
    if (!cid || !this.data.post) return;
    wx.showModal({
      title: '删除评论',
      content: '确定删除这条评论吗？',
      confirmColor: THEME.DANGER,
      success: async (res) => {
        if (!res.confirm) return;
        try {
          await api.posts.deleteComment(this.data.post.id, cid);
          const comments = (this.data.post.comments || []).filter(c => String(c.id) !== String(cid));
          this.setData({
            'post.comments': comments,
            'post.comment_count': comments.length
          });
        } catch (err) {
          wx.showToast({ title: (err && err.message) || '删除失败', icon: 'none' });
        }
      }
    });
  },

  deletePost() {
    if (!this.data.post) return;
    wx.showModal({
      title: '删除笔记',
      content: '删除后无法恢复，确定删除这篇笔记吗？',
      confirmColor: THEME.DANGER,
      success: async (res) => {
        if (!res.confirm) return;
        try {
          await api.posts.remove(this.data.post.id);
          const app = getApp();
          if (app && app.globalData) app.globalData.postsDirty = true;
          wx.showToast({ title: '已删除', icon: 'success' });
          setTimeout(() => wx.navigateBack(), 500);
        } catch (err) {
          wx.showToast({ title: (err && err.message) || '删除失败', icon: 'none' });
        }
      }
    });
  },

  onShareAppMessage() {
    const post = this.data.post || {};
    return {
      title: post.title || '一篇旅行笔记',
      path: '/subpages/post-detail/post-detail?id=' + encodeURIComponent(this.postId)
    };
  }
});
