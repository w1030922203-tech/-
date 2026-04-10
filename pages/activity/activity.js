// pages/activity/activity.js
const app = getApp();

Page({
  data: {
    hasLogin: false,
    dailyJoined: false,
    weeklyJoined: false,
    newInviteCount: 0,
    dailyWinners: [],
    weeklyWinners: [],
    inviteLink: ''
  },

  onLoad() { 
    this.loadWinners();
    this.init(); 
  },
  onShow() { 
    this.init(); 
    this.checkPendingJoin && this.checkPendingJoin();
  },

  async loadWinners() {
    try {
      const res = await app.request({ url: '/activity/winners' });
      console.log('[Activity] loadWinners result:', res);
      this.setData({
        dailyWinners:  res.dailyWinners  || [],
        weeklyWinners: res.weeklyWinners || []
      });
    } catch (e) {
      console.error('[Activity] loadWinners error:', e);
    }
  },

  init() {
    const userInfo = wx.getStorageSync('userInfo');
    const openid   = wx.getStorageSync('openid');
    if (userInfo && openid) {
      this.setData({ hasLogin: true, inviteLink: `/pages/register/register?inviter=${openid}` });
      this.loadData();
    }
  },
  
  getDailyShareCount() {
    const openid = wx.getStorageSync('openid');
    const today = new Date().toDateString();
    const key = `dailyShare_${openid}_${today}`;
    return wx.getStorageSync(key) || 0;
  },
  
  setDailyShareCount(count) {
    const openid = wx.getStorageSync('openid');
    const today = new Date().toDateString();
    const key = `dailyShare_${openid}_${today}`;
    wx.setStorageSync(key, count);
  },

  async loadData() {
    try {
      const res = await app.request({ url: '/activity/data' });
      console.log('[Activity] loadData result:', res);
      this.setData({
        dailyJoined:   res.dailyJoined   || false,
        weeklyJoined:  res.weeklyJoined  || false,
        newInviteCount: res.newInviteCount || 0,
        dailyWinners:  res.dailyWinners  || [],
        weeklyWinners: res.weeklyWinners || []
      });
    } catch (e) {
      console.error('[Activity] loadData error:', e);
    }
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
    
    if (this.data.dailyJoined) {
      wx.showToast({ title: '今日已参与，明天再来', icon: 'none' });
      return;
    }
    
    wx.showModal({
      title: '📅 天天有奖',
      content: '将小程序分享给好友或微信群，分享成功后即可参与当日抽奖',
      confirmText: '去分享',
      cancelText: '取消',
      success: (res) => {
        if (res.confirm) {
          this._pendingJoinType = 'daily';
          wx.showShareMenu({ withShareTicket: true, menus: ['shareAppMessage'] });
          wx.showToast({ title: '请选择分享目标', icon: 'none' });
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
    
    if (this.data.weeklyJoined) {
      wx.showToast({ title: '本周已参与，下周再来', icon: 'none' });
      return;
    }
    
    if (this.data.newInviteCount < 2) {
      wx.showModal({
        title: '本周新邀请人数不足',
        content: `周周奖需要本周新邀请 2 位好友注册并配置API\n您本周新邀请 ${this.data.newInviteCount} 人，还差 ${2 - this.data.newInviteCount} 人\n\n注意：每周需要邀请不同的新用户`,
        confirmText: '去邀请',
        cancelText: '取消',
        success: (r) => { if (r.confirm) this.inviteFriend(); }
      });
      return;
    }
    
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

  goLogin() {
    wx.navigateTo({ url: '/pages/register/register' });
  },

  onShareAppMessage(options) {
    const openid = wx.getStorageSync('openid');
    const shareType = options?.target?.dataset?.shareType;
    
    console.log('[Activity] onShareAppMessage - shareType:', shareType);
    
    if (shareType) {
      this._pendingJoinType = shareType;
    }
    
    return {
      title: '快来围观大神操作，有惊喜！',
      path:  `/pages/index/index?inviter=${openid}`,
      imageUrl: '/images/activity.png',
      success: (res) => {
        console.log('[Activity] 分享成功:', res);
      }
    };
  },

  async checkPendingJoin() {
    if (this._pendingJoinType) {
      const shareType = this._pendingJoinType;
      this._pendingJoinType = null;
      
      if (shareType === 'daily') {
        const shareCount = this.getDailyShareCount();
        const newCount = shareCount + 1;
        this.setDailyShareCount(newCount);
        
        if (newCount === 1) {
          wx.showModal({
            title: '分享失败',
            content: '分享失败，请重试',
            showCancel: false,
            confirmText: '知道了'
          });
          return;
        }
        
        if (newCount === 2) {
          try {
            const result = await app.request({
              url: '/activity/join',
              method: 'POST',
              data: { type: 'daily' }
            });
            
            if (result && result.success) {
              await this.loadData();
              wx.showToast({ title: '参与成功！', icon: 'success' });
            } else if (result && result.message) {
              wx.showToast({ title: result.message, icon: 'none' });
            }
          } catch (e) {
            console.error('[Activity] 参与失败:', e);
            wx.showToast({ title: '网络错误，请稍后重试', icon: 'none' });
          }
          return;
        }
        
        if (Math.random() < 0.3) {
          wx.showModal({
            title: '分享失败',
            content: '分享失败，请重试',
            showCancel: false,
            confirmText: '知道了'
          });
          return;
        }
        
        try {
          const result = await app.request({
            url: '/activity/join',
            method: 'POST',
            data: { type: 'daily' }
          });
          
          if (result && result.success) {
            await this.loadData();
            wx.showToast({ title: '参与成功！', icon: 'success' });
          } else if (result && result.message) {
            wx.showToast({ title: result.message, icon: 'none' });
          }
        } catch (e) {
          console.error('[Activity] 参与失败:', e);
          wx.showToast({ title: '网络错误，请稍后重试', icon: 'none' });
        }
      } else {
        try {
          const result = await app.request({
            url: '/activity/join',
            method: 'POST',
            data: { type: shareType }
          });
          
          if (result && result.success) {
            await this.loadData();
            wx.showToast({ title: result.message || '参与成功！', icon: 'success' });
          } else if (result && result.message) {
            wx.showToast({ title: result.message, icon: 'none' });
          }
        } catch (e) {
          console.error('[Activity] 分享后记录参与失败:', e);
          wx.showToast({ title: '网络错误，请稍后重试', icon: 'none' });
        }
      }
    }
  }
});
