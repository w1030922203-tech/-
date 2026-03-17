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
    inviteLink: '',
    pendingShareType: null  // 等待分享的活动类型：daily 或 weekly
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
    
    // 检查是否已参与
    if (this.data.dailyJoined) {
      wx.showToast({ title: '今日已参与，明日再来', icon: 'none' });
      return;
    }
    
    // 提示用户分享
    wx.showModal({
      title: '📅 天天有奖',
      content: '将小程序分享给好友或微信群，分享后自动参与当日抽奖',
      confirmText: '去分享',
      cancelText: '取消',
      success: (res) => {
        if (res.confirm) {
          // 设置等待分享的类型
          this.setData({ pendingShareType: 'daily' });
          // 打开分享菜单
          wx.showShareMenu({ withShareTicket: true, menus: ['shareAppMessage'] });
          wx.showToast({ title: '分享后返回', icon: 'none' });
        }
      }
    });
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
    
    // 检查是否已参与
    if (this.data.weeklyJoined) {
      wx.showToast({ title: '本周已参与，下周再来', icon: 'none' });
      return;
    }
    
    // 检查邀请人数
    if (this.data.inviteCount < 2) {
      wx.showModal({
        title: '邀请人数不足',
        content: `周周奖需要邀请 2 位好友注册，您还差 ${2 - this.data.inviteCount} 人\n\n请继续分享邀请好友，好友注册后自动计入`,
        confirmText: '去邀请',
        cancelText: '取消',
        success: (r) => { if (r.confirm) this.inviteFriend(); }
      });
      return;
    }
    
    // 邀请满 2 人，直接参与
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
    
    // 如果有等待分享的活动类型，分享成功后记录参与（仅天天有奖）
    if (this.data.pendingShareType === 'daily') {
      const type = this.data.pendingShareType;
      // 清除等待状态
      this.setData({ pendingShareType: null });
      
      // 调用 API 记录参与
      app.request({
        url: '/activity/join',
        method: 'POST',
        data: { type: type }
      }).then(res => {
        if (res && res.success) {
          // 更新参与状态
          this.setData({ dailyJoined: true });
          wx.showToast({ title: '分享成功，已参与今日抽奖', icon: 'success' });
        } else if (res && res.message) {
          wx.showToast({ title: res.message, icon: 'none' });
        }
      }).catch(e => {
        console.error('[Activity] 分享后记录参与失败:', e);
        wx.showToast({ title: '网络错误，请稍后重试', icon: 'none' });
      });
    }
    
    // 返回分享配置
    return {
      title: '快来围观大神操作，有惊喜！',
      path:  `/pages/register/register?inviter=${openid}`,
      imageUrl: '/images/share-cover.png'
    };
  }
});
