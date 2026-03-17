// pages/activity/activity.js
const app = getApp();

Page({
  data: {
    hasLogin: false,
    dailyJoined: false,
    weeklyJoined: false,
    inviteCount: 0,
    dailyWinners: [],
    weeklyWinners: [],
    inviteLink: ''
  },

  onLoad() { this.init(); },
  onShow() { this.init(); },

  init() {
    const userInfo = wx.getStorageSync('userInfo');
    const openid   = wx.getStorageSync('openid');
    if (userInfo && openid) {
      this.setData({ hasLogin: true, inviteLink: `/pages/register/register?inviter=${openid}` });
      this.loadData();
    }
  },

  async loadData() {
    try {
      const res = await app.request({ url: '/activity/data' });
      this.setData({
        dailyJoined:   res.dailyJoined   || false,
        weeklyJoined:  res.weeklyJoined  || false,
        inviteCount:   res.inviteCount   || 0,
        dailyWinners:  res.dailyWinners  || [],
        weeklyWinners: res.weeklyWinners || []
      });
    } catch (e) {}
  },

  async joinDaily() {
    const token = wx.getStorageSync('token');
    if (!this.data.hasLogin || !token) {
      wx.showModal({
        title: '提示',
        content: '请先登录',
        confirmText: '去登录',
        success: (res) => {
          if (res.confirm) {
            wx.navigateTo({ url: '/pages/register/register' });
          }
        }
      });
      return;
    }
    // 触发分享，分享后记录参与
    wx.showShareMenu({ withShareTicket: true, menus: ['shareAppMessage'] });
    try {
      const res = await app.request({ url: '/activity/join', method: 'POST', data: { type: 'daily' } });
      if (res && res.success) {
        this.setData({ dailyJoined: true });
        wx.showToast({ title: '签到成功', icon: 'success' });
      } else if (res && res.message) {
        wx.showToast({ title: res.message, icon: 'none' });
      }
    } catch (e) {
      console.error('[Activity] joinDaily error:', e);
      wx.showToast({ title: '网络错误，请稍后重试', icon: 'none' });
    }
  },

  async joinWeekly() {
    const token = wx.getStorageSync('token');
    if (!this.data.hasLogin || !token) {
      wx.showModal({
        title: '提示',
        content: '请先登录',
        confirmText: '去登录',
        success: (res) => {
          if (res.confirm) {
            wx.navigateTo({ url: '/pages/register/register' });
          }
        }
      });
      return;
    }
    if (this.data.inviteCount < 2) {
      wx.showModal({
        title: '邀请人数不足',
        content: `周周奖需要邀请 2 位好友注册，您还差 ${2 - this.data.inviteCount} 人`,
        confirmText: '去邀请',
        success: (r) => { if (r.confirm) this.inviteFriend(); }
      });
      return;
    }
    wx.showShareMenu({ withShareTicket: true, menus: ['shareAppMessage'] });
    try {
      const res = await app.request({ url: '/activity/join', method: 'POST', data: { type: 'weekly' } });
      if (res && res.success) {
        this.setData({ weeklyJoined: true });
        wx.showToast({ title: '参与成功', icon: 'success' });
      } else if (res && res.message) {
        wx.showToast({ title: res.message, icon: 'none' });
      }
    } catch (e) {
      console.error('[Activity] joinWeekly error:', e);
      wx.showToast({ title: '网络错误，请稍后重试', icon: 'none' });
    }
  },

  inviteFriend() {
    wx.showShareMenu({ withShareTicket: true, menus: ['shareAppMessage', 'shareTimeline'] });
    wx.showToast({ title: '点击右上角分享', icon: 'none' });
  },

  onShareAppMessage() {
    const openid = wx.getStorageSync('openid');
    return {
      title: '我在参加币圈收益率竞赛，快来加入！',
      path:  `/pages/register/register?inviter=${openid}`,
      imageUrl: '/images/share-cover.png'
    };
  }
});
