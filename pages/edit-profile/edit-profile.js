const app = getApp();
Page({
  data: { nickname:'', signature:'', avatar:'', loading:false, avatarUploading:false, newAvatarUrl:'' },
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
        this.setData({avatar:path, avatarUploading:true, newAvatarUrl:''});
        this.uploadAvatar(path);
      }
    });
  },
  uploadAvatar(path) {
    const token=wx.getStorageSync('token');
    const that = this;
    wx.uploadFile({
      url:`${app.globalData.serverUrl}/user/upload-avatar`,
      filePath:path, name:'avatar',
      header:{'Authorization':`Bearer ${token}`},
      success(res) {
        try {
          const d=JSON.parse(res.data);
          if (d.success && d.avatarUrl) {
            that.setData({newAvatarUrl: d.avatarUrl, avatarUploading:false});
            const u = {...wx.getStorageSync('userInfo'), avatar: d.avatarUrl};
            app.updateUserInfo(u);
          } else {
            that.setData({avatarUploading:false});
          }
        } catch(e) {
          that.setData({avatarUploading:false});
        }
      },
      fail() {
        that.setData({avatarUploading:false});
      }
    });
  },
  async save() {
    if (!this.data.nickname.trim()) { wx.showToast({title:'昵称不能为空',icon:'none'}); return; }
    
    this.setData({loading:true});
    try {
      let avatarUrl = this.data.newAvatarUrl || this.data.avatar;
      if (avatarUrl && avatarUrl.startsWith('wxfile://')) {
        avatarUrl = '';
      }
      
      const res=await app.request({url:'/user/update-profile',method:'POST',
        data:{nickname:this.data.nickname.trim(),signature:this.data.signature,avatar:avatarUrl}});
      if (res.success) {
        const u={...wx.getStorageSync('userInfo'),...res.user};
        app.updateUserInfo(u);
        wx.showToast({title:'保存成功',icon:'success'});
        setTimeout(()=>wx.navigateBack(),800);
      }
    } catch(e){ wx.showToast({title:'保存失败',icon:'none'}); }
    finally{ this.setData({loading:false}); }
  }
});
