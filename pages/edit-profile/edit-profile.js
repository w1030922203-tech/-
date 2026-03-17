const app = getApp();
Page({
  data: { nickname:'', signature:'', avatar:'', loading:false },
  onLoad() {
    const u=wx.getStorageSync('userInfo')||{};
    this.setData({ nickname:u.nickname||'', signature:u.signature||'', avatar:u.avatar||'' });
  },
  onNicknameInput(e) { this.setData({nickname:e.detail.value}); },
  onSignatureInput(e){ this.setData({signature:e.detail.value}); },
  chooseAvatar() {
    wx.chooseImage({ count:1, sizeType:['compressed'], sourceType:['album','camera'],
      success: res => {
        const path=res.tempFilePaths[0];
        this.setData({avatar:path});
        this.uploadAvatar(path);
      }
    });
  },
  async uploadAvatar(path) {
    const token=wx.getStorageSync('token');
    wx.uploadFile({
      url:`${app.globalData.serverUrl}/user/upload-avatar`,
      filePath:path, name:'avatar',
      header:{'Authorization':`Bearer ${token}`},
      success: res => {
        const d=JSON.parse(res.data);
        if (d.avatarUrl) this.setData({avatar:d.avatarUrl});
      }
    });
  },
  async save() {
    if (!this.data.nickname.trim()) { wx.showToast({title:'昵称不能为空',icon:'none'}); return; }
    this.setData({loading:true});
    try {
      const res=await app.request({url:'/user/update-profile',method:'POST',
        data:{nickname:this.data.nickname.trim(),signature:this.data.signature,avatar:this.data.avatar}});
      if (res.success) {
        const u={...wx.getStorageSync('userInfo'),...res.user};
        wx.setStorageSync('userInfo',u);
        app.globalData.userInfo=u;
        wx.showToast({title:'保存成功',icon:'success'});
        setTimeout(()=>wx.navigateBack(),1200);
      }
    } catch(e){ wx.showToast({title:'保存失败',icon:'none'}); }
    finally{ this.setData({loading:false}); }
  }
});
