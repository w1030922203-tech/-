// pages/notifications/notifications.js
const app = getApp();

Page({
  data: {
    notifications: [],
    unreadCount: 0,
    activeTab: 'all',
    page: 1,
    hasMore: true,
    loading: false
  },

  onLoad()  { this.load(true); },
  onShow()  { this.load(true); },

  async load(reset = false) {
    if (this.data.loading) return;
    this.setData({ loading: true });
    try {
      const page = reset ? 1 : this.data.page;
      const res = await app.request({
        url: '/notifications',
        data: { tab: this.data.activeTab, page, limit: 20 }
      });
      const list = res.list || [];
      this.setData({
        notifications: reset ? list : [...this.data.notifications, ...list],
        unreadCount:   res.unreadCount || 0,
        page:          page + 1,
        hasMore:       list.length >= 20
      });
    } catch (e) {
      // 网络失败时展示空列表，不展示假数据
    } finally {
      this.setData({ loading: false });
    }
  },

  switchTab(e) {
    const tab = e.currentTarget.dataset.tab;
    this.setData({ activeTab: tab, notifications: [], page: 1, hasMore: true });
    this.load(true);
  },

  async markAllRead() {
    await app.request({ url: '/notifications/read-all', method: 'POST' });
    this.setData({
      notifications: this.data.notifications.map(n => ({ ...n, isRead: true })),
      unreadCount: 0
    });
    wx.showToast({ title: '已全部标记已读', icon: 'success' });
  },

  async onTap(e) {
    const item = e.currentTarget.dataset.item;
    if (!item.isRead) {
      await app.request({ url: `/notifications/${item._id}/read`, method: 'POST' });
      this.setData({
        notifications: this.data.notifications.map(n =>
          n._id === item._id ? { ...n, isRead: true } : n
        ),
        unreadCount: Math.max(0, this.data.unreadCount - 1)
      });
    }
  },

  onReachBottom() { this.load(false); },

  formatTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const now = new Date();
    const diff = now - d;
    if (diff < 60000)  return '刚刚';
    if (diff < 3600000) return Math.floor(diff / 60000) + '分钟前';
    if (diff < 86400000) return Math.floor(diff / 3600000) + '小时前';
    return d.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
  }
});
