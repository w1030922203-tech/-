const app = getApp();
Page({
  data: {
    hasLogin: false, userInfo: null, myStats: null,
    monthTop3: [], noticeIndex: 0, loading: false,
    notices: [
      '🏆 月榜第一名奖励 1000U，每月1日清零重计',
      '🎁 天天有奖：分享即参与每日100U抽奖',
      '📅 参赛资格：月内至少统计25天收益率',
      '🎯 年榜第一名奖励 10000U，需统计250天',
      '💎 成为股东：邀请下级永久享50%返佣',
      '📊 总榜永久累计，不清零不限时'
    ]
  },
  onLoad()   { this.checkLogin(); },
  onShow()   { this.checkLogin(); this.loadDashboard(); },
  onUnload() { if (this._t) clearInterval(this._t); },

  checkLogin() {
    const u = wx.getStorageSync('userInfo'), t = wx.getStorageSync('token');
    if (t && u) { app.globalData.userInfo = u; app.globalData.token = t; this.setData({ hasLogin:true, userInfo:u }); }
    else this.setData({ hasLogin:false, userInfo:null });
  },

  async loadDashboard() {
    this.setData({ loading:true });
    try {
      // 使用全局实时数据（所有页面共享）
      const realtimeData = await getApp().getRealtimeData(true);  // 强制刷新
      if (realtimeData && realtimeData.success) {
        const myStats = {
          monthRate: parseFloat(realtimeData.monthRate || 0).toFixed(2),
          monthDays: realtimeData.monthDays || 0,
          monthRank: realtimeData.monthRank || 0,
          yearRate: parseFloat(realtimeData.yearRate || 0).toFixed(2),
          yearDays: realtimeData.yearDays || 0,
          yearRank: realtimeData.yearRank || 0,
          totalRate: parseFloat(realtimeData.totalRate || 0).toFixed(2),
          totalDays: realtimeData.totalDays || 0,
          totalRank: realtimeData.totalRank || 0,
          totalAssets: parseFloat(realtimeData.totalAssets || 0).toFixed(2)
        };
        this.setData({ myStats });
        
        // Top3 从全局数据获取
        const formattedTop3 = (realtimeData.rankings?.monthRankings || []).map(item => ({
          ...item,
          rate: parseFloat(item.rate || 0).toFixed(2),
          totalAssets: parseFloat(item.totalAssets || 0).toFixed(2)
        }));
        this.setData({ monthTop3: formattedTop3 });
      }
    } catch(e) {
      console.error('[Index] loadDashboard error:', e);
    }
    finally { this.setData({ loading:false }); }
    this._t && clearInterval(this._t);
    this._t = setInterval(() => {
      this.setData({ noticeIndex:(this.data.noticeIndex+1)%this.data.notices.length });
    }, 3500);
  },

  onPullDownRefresh() { this.loadDashboard().then(()=>wx.stopPullDownRefresh()); },
  goToRanking()    { wx.switchTab({ url:'/pages/ranking/ranking' }); },
  goToRegister()   { wx.navigateTo({ url:'/pages/register/register' }); },
  goToActivity()   { wx.navigateTo({ url:'/pages/activity/activity' }); },
  goToPartner()    { wx.navigateTo({ url:'/pages/partner/partner' }); },
  goToAssets()     { this.data.hasLogin ? wx.switchTab({url:'/pages/assets/assets'}) : wx.navigateTo({url:'/pages/register/register'}); },
  goToApiConfig()  { this.data.hasLogin ? wx.navigateTo({url:'/pages/api-config/api-config'}) : wx.navigateTo({url:'/pages/register/register'}); },
  goToUserDetail(e){ wx.navigateTo({ url:`/pages/user-detail/user-detail?userId=${e.currentTarget.dataset.userid}` }); }
});
