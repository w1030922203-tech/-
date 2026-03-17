const app = getApp();
Page({
  data: { amount:'', address:'', network:'TRC20', remark:'', earnings:0, submitting:false,
    networks:['TRC20','ERC20','BEP20'] },
  onLoad(o) { this.setData({earnings:parseFloat(o.amount||0), amount:o.amount||''}); },
  onAmountInput(e)  { this.setData({amount:e.detail.value}); },
  onAddressInput(e) { this.setData({address:e.detail.value.trim()}); },
  onRemarkInput(e)  { this.setData({remark:e.detail.value}); },
  onNetworkChange(e){ this.setData({network:this.data.networks[e.detail.value]}); },
  async submit() {
    const {amount,address,network,earnings}=this.data;
    if (!amount||parseFloat(amount)<=0) { wx.showToast({title:'请输入提现金额',icon:'none'}); return; }
    if (parseFloat(amount)<10) { wx.showToast({title:'最低提现10U',icon:'none'}); return; }
    if (parseFloat(amount)>earnings) { wx.showToast({title:'超过可用余额',icon:'none'}); return; }
    if (!address) { wx.showToast({title:'请输入USDT地址',icon:'none'}); return; }
    const m=await new Promise(r=>wx.showModal({title:'确认提现',content:`提现 $${amount} USDT 到 ${network} 地址\n${address}\n\n审核通过后1-3工作日内打款`,confirmText:'确认提现',success:r}));
    if (!m.confirm) return;
    this.setData({submitting:true});
    try {
      const res=await app.request({url:'/partner/withdraw',method:'POST',data:{amount:parseFloat(amount),address,network,remark:this.data.remark}});
      if (res.success) { wx.showToast({title:'提现申请已提交',icon:'success'}); setTimeout(()=>wx.navigateBack(),1500); }
      else wx.showModal({title:'提交失败',content:res.message||'请稍后重试',showCancel:false});
    } catch(e){ wx.showToast({title:'网络错误',icon:'none'}); }
    finally{ this.setData({submitting:false}); }
  }
});
