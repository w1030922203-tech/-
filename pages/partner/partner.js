const app = getApp();
Page({
  data: {
    hasLogin:false, userInfo:null,
    isPartner:false, inviteCount:0, inviteList:[], earnings:0,
    exchangeHistory:[], loading:false, promoCode:''
  },
  onLoad()  { this.init(); },
  onShow()  { this.init(); },
  async init() {
    const u=wx.getStorageSync('userInfo'), t=wx.getStorageSync('token');
    if (!t||!u) { this.setData({hasLogin:false}); return; }
    this.setData({hasLogin:true, userInfo:u});
    this.setData({loading:true});
    try {
      const res=await app.request({url:'/partner/data'});
      this.setData({
        isPartner:  res.isPartner||false,
        inviteCount:res.inviteCount||0,
        inviteList: res.inviteList||[],
        earnings:   res.earnings||0,
        exchangeHistory: res.exchangeHistory||[],
        promoCode:  res.promoCode||''
      });
    } catch(e){} finally{this.setData({loading:false});}
  },
  onShareAppMessage() {
    const openid=wx.getStorageSync('openid');
    return { title:'快来观战大神操作，有惊喜！', path:`/pages/index/index?inviter=${openid}`, imageUrl:'/images/activity.png' };
  },
  copyPromoCode() {
    const code = this.data.promoCode;
    if (!code) { wx.showToast({title:'暂无推广码',icon:'none'}); return; }
    wx.setClipboardData({
      data: code,
      success: () => {
        wx.showToast({title:'推广码已复制',icon:'success'});
      }
    });
  },
  applyExchange: async function() {
    const { earnings } = this.data;
    if (earnings <= 0) { wx.showToast({ title: '暂无可兑换余额', icon: 'none' }); return; }
    if (earnings < 10) { wx.showToast({ title: '最低兑换 10 积分', icon: 'none' }); return; }
    
    const m = await new Promise(r => wx.showModal({
      title: '确认兑换',
      content: `申请兑换 ¥${earnings} 积分\n\n兑换申请提交后，管理员会处理发放`,
      confirmText: '确认申请',
      success: r
    }));
    if (!m.confirm) return;
    
    wx.showLoading({ title: '提交中...' });
    try {
      const res = await app.request({
        url: '/partner/exchange',
        method: 'POST',
        data: { amount: earnings }
      });
      if (res.success) {
        wx.showToast({ title: '兑换申请已提交', icon: 'success' });
        this.init();
      } else {
        wx.showModal({ title: '提交失败', content: res.message || '请稍后重试', showCancel: false });
      }
    } catch (e) {
      wx.showToast({ title: '网络错误', icon: 'none' });
    } finally {
      wx.hideLoading();
    }
  },
  viewInviteDetail() {
    if (!this.data.inviteList.length) { wx.showToast({title:'暂无邀请记录',icon:'none'}); return; }
    const names=this.data.inviteList.map((u,i)=>`${i+1}. ${u.nickname||'用户'}`).join('\n');
    wx.showModal({ title:`我的邀请名单 (${this.data.inviteCount}人)`, content:names, showCancel:false });
  }
});
