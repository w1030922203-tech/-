const app = getApp();
Page({
  data: {
    hasLogin:false, userInfo:null,
    isPartner:false, inviteCount:0, inviteList:[], earnings:0,
    withdrawHistory:[], loading:false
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
        withdrawHistory: res.withdrawHistory||[]
      });
    } catch(e){} finally{this.setData({loading:false});}
  },
  copyInviteLink() {
    const openid=wx.getStorageSync('openid');
    const link=`https://你的域名/register?inviter=${openid}`;
    wx.setClipboardData({ data:link, success:()=>wx.showToast({title:'邀请链接已复制',icon:'success'}) });
  },
  shareInvite() {
    wx.showShareMenu({ withShareTicket:true, menus:['shareAppMessage','shareTimeline'] });
    wx.showToast({ title:'点击右上角分享', icon:'none' });
  },
  onShareAppMessage() {
    const openid=wx.getStorageSync('openid');
    return { title:'我在参加数据记录活动，来一起赚积分！', path:`/pages/register/register?inviter=${openid}`, imageUrl:'/images/share-cover.png' };
  },
  async applyWithdraw() {
    const { earnings } = this.data;
    if (earnings <= 0) { wx.showToast({ title: '暂无可兑换余额', icon: 'none' }); return; }
    if (earnings < 10) { wx.showToast({ title: '最低兑换 10 积分', icon: 'none' }); return; }
    
    const m = await new Promise(r => wx.showModal({
      title: '确认兑换',
      content: `申请兑换 ¥${earnings} 积分\n\n兑换申请提交后，管理员会根据您的信息审核发放`,
      confirmText: '确认申请',
      success: r
    }));
    if (!m.confirm) return;
    
    wx.showLoading({ title: '提交中...' });
    try {
      const res = await app.request({
        url: '/partner/withdraw',
        method: 'POST',
        data: { amount: earnings }
      });
      if (res.success) {
        wx.showToast({ title: '提现申请已提交', icon: 'success' });
        this.init(); // 刷新数据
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
    const names=this.data.inviteList.map((u,i)=>`${i+1}. ${u.nickname||'用户'} (${u.status==='approved'?'已审核':'审核中'})`).join('\n');
    wx.showModal({ title:`我的邀请名单 (${this.data.inviteCount}人)`, content:names, showCancel:false });
  }
});
