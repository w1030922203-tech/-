const app = getApp();
Page({
  data: {
    hasLogin: false, userInfo: null, myStats: null,
    monthTop3: [], noticeIndex: 0, loading: false,
    showPromoModal: false,
    notices: [
      '🏆 月榜第一名奖励 1000U，每月1日清零重计',
      '🎁 天天有奖：分享即参与每日100U抽奖',
      '📅 参赛资格：月内至少统计25天收益率',
      '🎯 年榜第一名奖励 10000U，需统计250天',
      '💎 成为股东：邀请下级永久享50%返佣',
      '📊 总榜永久累计，不清零不限时'
    ]
  },
  
  onLoad(o)   { 
    if (o.inviter) {
      wx.setStorageSync('inviter', o.inviter);
    }
    if (o.promoCode) {
      wx.setStorageSync('promoCode', o.promoCode);
    }
    this.checkLogin(); 
    this.checkPromoPopup();
  },
  onShow()   { 
    const userInfo = app.globalData.userInfo || wx.getStorageSync('userInfo');
    const token = app.globalData.token || wx.getStorageSync('token');
    if (token && userInfo) {
      this.setData({ hasLogin: true, userInfo });
    }
    app.getRealtimeData(true);
    this.loadDashboard();
  },
  onUnload() { 
    if (this._t) clearInterval(this._t);
  },

  async checkLogin() {
    const u = wx.getStorageSync('userInfo'), t = wx.getStorageSync('token');
    if (t && u) { 
      app.globalData.userInfo = u; 
      app.globalData.token = t; 
      this.setData({ hasLogin:true, userInfo:u });
    } else if (app.globalData.userInfo && app.globalData.token) {
      this.setData({ hasLogin:true, userInfo: app.globalData.userInfo });
    } else {
      this.setData({ hasLogin:false, userInfo:null });
    }
  },

  async loadDashboard() {
    try {
      // 未登录用户也能看到 Top3 排行榜
      if (!this.data.hasLogin) {
        const top3Res = await app.request({ url: '/ranking/top3' });
        if (top3Res && top3Res.month && top3Res.month.length > 0) {
          const formattedTop3 = top3Res.month.slice(0, 3).map(item => ({
            ...item,
            rate: item.rate,
            totalPoints: item.totalPoints
          }));
          this.setData({ monthTop3: formattedTop3 });
        }
        return;
      }
      
      // 已登录用户获取完整数据
      const realtimeData = await getApp().getRealtimeData();
      if (realtimeData && realtimeData.success) {
        const myStats = {
          monthRate: realtimeData.monthRate,
          monthDays: realtimeData.monthDays || 0,
          monthRank: realtimeData.monthRank || 0,
          yearRate: realtimeData.yearRate,
          yearDays: realtimeData.yearDays || 0,
          yearRank: realtimeData.yearRank || 0,
          totalRate: realtimeData.totalRate,
          totalDays: realtimeData.totalDays || 0,
          totalRank: realtimeData.totalRank || 0,
          totalPoints: realtimeData.totalPoints
        };
        this.setData({ myStats });
        
        const formattedTop3 = (realtimeData.rankings?.monthRankings || []).slice(0, 3).map(item => ({
          ...item,
          rate: item.rate,
          totalPoints: item.totalPoints
        }));
        this.setData({ monthTop3: formattedTop3 });
      }
    } catch(e) {
      console.error('[Index] loadDashboard error:', e);
    }
    this._t && clearInterval(this._t);
    this._t = setInterval(() => {
      this.setData({ noticeIndex:(this.data.noticeIndex+1)%this.data.notices.length });
    }, 3500);
  },

  goToRanking()    { wx.switchTab({ url:'/pages/ranking/ranking' }); },
  goToRegister()   { wx.navigateTo({ url:'/pages/register/register' }); },
  goToActivity()   { wx.navigateTo({ url:'/pages/activity/activity' }); },
  goToPartner()    { wx.navigateTo({ url:'/pages/partner/partner' }); },
  goToAssets()     { this.data.hasLogin ? wx.switchTab({url:'/pages/assets/assets'}) : wx.navigateTo({url:'/pages/register/register'}); },
  goToApiConfig()  { this.data.hasLogin ? wx.navigateTo({url:'/pages/api-config/api-config'}) : wx.navigateTo({url:'/pages/register/register'}); },
  goToUserDetail(e){ wx.navigateTo({ url:`/pages/user-detail/user-detail?userId=${e.currentTarget.dataset.userid}` }); },

  checkPromoPopup() {
    const token = wx.getStorageSync('token');
    if (token) return;
    const promoDismissed = wx.getStorageSync('promoDismissed');
    if (promoDismissed) return;
    this.setData({ showPromoModal: true });
  },

  closePromoModal() {
    this.setData({ showPromoModal: false });
    wx.setStorageSync('promoDismissed', '1');
  },

  promoGoRegister() {
    this.setData({ showPromoModal: false });
    wx.navigateTo({ url: '/pages/register/register' });
  },

  onAvatarError(e) {
    const idx = e.currentTarget.dataset.index;
    const key = `monthTop3[${idx}].avatar`;
    this.setData({ [key]: '/images/default-avatar.png' });
  }
});
