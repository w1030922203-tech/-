const app = getApp();
Page({
  data: {
    userInfo:null, hasLogin:false, stats:null, statusBanner:null,
    partnerEarnings:0,
    privacyText:'公开',
    privacyOptions:['公开','仅关注者可见','完全私密'],
    privacyValues:['public','friends','private']
  },

  onLoad() { this.init(); },
  onShow() { this.init(); },

  async init() {
    const token = wx.getStorageSync('token');
    let userInfo = wx.getStorageSync('userInfo');
    if (token && userInfo) {
      try {
        const res = await app.request({ url:'/user/profile' });
        if (res.success && res.user) {
          userInfo = res.user;
          wx.setStorageSync('userInfo', userInfo);
          app.globalData.userInfo = userInfo;
        }
      } catch(e) {}
      const privacyIdx = ['public','friends','private'].indexOf(userInfo.privacyLevel||'public');
      this.setData({
        hasLogin:true, userInfo,
        privacyText: ['公开','仅关注者可见','完全私密'][privacyIdx>=0?privacyIdx:0]
      });
      this.checkStatusBanner(userInfo);
      this.loadStats();
      this.loadPartnerEarnings();
    } else {
      this.setData({ hasLogin:false, userInfo:null, stats:null, statusBanner:null });
    }
  },

  checkStatusBanner(u) {
    if (u.status==='pending')  this.setData({statusBanner:{type:'pending',  msg:'账号审核中，通过后即可参与竞赛和抽奖'}});
    else if (u.status==='rejected') this.setData({statusBanner:{type:'rejected', msg:`审核未通过：${u.rejectReason||'请用专属链接重新注册后申请'}`}});
    else this.setData({statusBanner:null});
  },

  async loadStats() {
    try {
      // 使用全局实时数据（所有页面共享）
      const realtimeData = await getApp().getRealtimeData();
      if (realtimeData && realtimeData.success) {
        this.setData({
          stats: {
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
          }
        });
      }
    } catch(e) {}
  },

  async loadPartnerEarnings() {
    try {
      const res = await app.request({url:'/partner/data'});
      this.setData({ partnerEarnings: res.earnings||0 });
    } catch(e) {}
  },

  goToEditProfile() { wx.navigateTo({url:'/pages/edit-profile/edit-profile'}); },
  goToRegister()    { wx.navigateTo({url:'/pages/register/register'}); },
  goToApiConfig()   { wx.navigateTo({url:'/pages/api-config/api-config'}); },
  goToPartner()     { wx.navigateTo({url:'/pages/partner/partner'}); },
  goToActivity()    { wx.navigateTo({url:'/pages/activity/activity'}); },
  goToNotifications(){ wx.navigateTo({url:'/pages/notifications/notifications'}); },
  goToAdmin()       { wx.navigateTo({url:'/pages/admin/admin'}); },

  goToPrivacy() {
    const u = this.data.userInfo;
    const cur = ['public','friends','private'].indexOf(u.privacyLevel||'public');
    wx.showActionSheet({
      itemList:['公开（所有人可查看资产）','仅关注者可见','完全私密'],
      success: async (res) => {
        const vals=['public','friends','private'];
        const val=vals[res.tapIndex];
        try {
          await app.request({url:'/user/update-profile',method:'POST',data:{
            nickname:u.nickname, signature:u.signature||'', avatar:u.avatar||'', privacyLevel:val
          }});
          const newU={...u,privacyLevel:val};
          wx.setStorageSync('userInfo',newU);
          this.setData({
            userInfo:newU,
            privacyText:['公开','仅关注者可见','完全私密'][res.tapIndex]
          });
          wx.showToast({title:'隐私设置已更新',icon:'success'});
        } catch(e){ wx.showToast({title:'设置失败',icon:'none'}); }
      }
    });
  },

  async logout() {
    const res = await new Promise(r=>wx.showModal({
      title:'确认退出？', content:'退出后需要重新登录',
      confirmText:'退出', confirmColor:'#ef4444', success:r
    }));
    if (res.confirm) {
      ['token','userInfo','openid'].forEach(k=>wx.removeStorageSync(k));
      app.globalData.token=null; app.globalData.userInfo=null;
      this.setData({hasLogin:false, userInfo:null, stats:null, statusBanner:null});
    }
  },

  clearCache() {
    wx.clearStorageSync();
    wx.showToast({title:'缓存已清除',icon:'success'});
    setTimeout(()=>this.init(), 500);
  }
});
