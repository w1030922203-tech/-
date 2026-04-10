// register.js
// 核心商业逻辑：用户必须通过平台提供的推荐链接在平台注册，填写UID才能参赛
const app = getApp();

Page({
  data: {
    step: 1,  // 1:选平台 + 推荐链接  2:填写 UID/昵称  3:审核状态
    testMode: false,  // 测试模式开关（开发测试用，无需微信登录）
    platforms: [
      {
        id: 'binance',
        name: 'bian',
        icon: '/images/bian.png',
        desc: '',
        commission: '新用户节省 35% 手续，每月手动',
        referralUrl: '',
        referralCode: '',
        uidGuide: '登录平台 → 右上角头像 → 账户信息 → 用户 ID'
      },
      {
        id: 'okx',
        name: 'ouyi',
        icon: '/images/ouyi.png',
        desc: '',
        commission: '新用户节省 40% 手续，每月手动',
        referralUrl: '',
        referralCode: '',
        uidGuide: '登录平台 → 头像 → 账户设置 → UID'
      },
      {
        id: 'huobi',
        name: 'huobi',
        icon: '/images/huobi.png',
        desc: '',
        commission: '新用户节省 40% 手续，每月手动',
        referralUrl: '',
        referralCode: '',
        uidGuide: '登录平台 → 个人中心 → 账号 UID'
      },
      {
        id: 'gate',
        name: 'gate',
        icon: '/images/gate.png',
        desc: '',
        commission: '新用户节省 50% 手续，每月手动',
        referralUrl: '',
        referralCode: '',
        uidGuide: '登录平台 → 头像 → 账户信息 → 我的 UID'
      }
    ],
    selectedPlatform: null,
    linkCopied: false,   // 是否已复制链接
    uid: '',
    nickname: '',
    inviter: '',
    promoCode: '',
    loading: false,
    userStatus: null,
    rejectReason: ''
  },

  onLoad(options) {
    if (options.inviter) {
      this.setData({ inviter: options.inviter });
      wx.setStorageSync('inviter', options.inviter);
    }
    if (options.promoCode) {
      this.setData({ promoCode: options.promoCode });
      wx.setStorageSync('promoCode', options.promoCode);
    }
    const savedPromoCode = wx.getStorageSync('promoCode');
    if (savedPromoCode && !this.data.promoCode) {
      this.setData({ promoCode: savedPromoCode });
    }
    
    // 检查是否是刚注册的用户
    const justRegistered = wx.getStorageSync('justRegistered');
    if (justRegistered) {
      // 清除标记并跳转到API配置页面
      wx.removeStorageSync('justRegistered');
      wx.navigateTo({ url: '/pages/api-config/api-config' });
      return;
    }
    
    // 检查用户状态
    const userInfo = wx.getStorageSync('userInfo');
    if (userInfo) {
      // 审核未通过的用户可以重新注册
      if (userInfo.status === 'rejected') {
        wx.showModal({
          title: '注册未通过',
          content: `您的注册申请未通过审核。\n原因：${userInfo.rejectReason || '无'}\n\n请修改信息后重新提交。`,
          confirmText: '重新注册',
          showCancel: false,
          success: () => {
            // 清除旧数据，允许重新注册
            wx.removeStorageSync('token');
            wx.removeStorageSync('userInfo');
            wx.removeStorageSync('openid');
            app.globalData.token = null;
            app.globalData.userInfo = null;
            app.globalData.openid = null;
          }
        });
        return;
      }
      // 已通过或审核中的用户跳转到API配置页面
      wx.navigateTo({ url: '/pages/api-config/api-config' });
    }
    
    // 从服务器加载推荐链接
    this.loadRefLinks();
  },
  
  // 加载推荐链接
  async loadRefLinks() {
    try {
      const res = await app.request({ url: '/ref-links' });
      if (res) {
        const platforms = this.data.platforms.map(ex => {
          const link = res[ex.id];
          if (link) {
            return {
              ...ex,
              referralUrl: link.url || '',
              referralCode: link.code || ''
            };
          }
          return ex;
        });
        this.setData({ platforms });
      }
    } catch (e) {
      console.error('[Register] 加载推荐链接失败:', e);
    }
  },

  selectPlatform(e) {
    const id = e.currentTarget.dataset.id;
    const ex = this.data.platforms.find(x => x.id === id);
    
    wx.showModal({
      title: ex.name,
      content: '将跳转到 ' + ex.name + ' 官网进行注册\n\n注册完成后请返回填写 UID',
      confirmText: '去注册',
      cancelText: '取消',
      success: (res) => {
        if (res.confirm) {
          this.setData({ selectedPlatform: ex, linkCopied: true });
          wx.setClipboardData({
            data: ex.referralUrl,
            success: () => {
              wx.showModal({
                title: '复制成功',
                content: '注册链接已复制，请在浏览器中打开\n\n注册完成后返回小程序填写 UID',
                showCancel: false,
                confirmText: '我知道了',
                success: () => {
                  this.setData({ step: 2 });
                }
              });
            }
          });
        }
      }
    });
  },

  goToFillUid() {
    if (!this.data.selectedPlatform) {
      wx.showToast({ title: '请先选择平台', icon: 'none' });
      return;
    }
    this.setData({ step: 2 });
  },

  backToStep1() {
    this.setData({ step: 1, uid: '', nickname: '', linkCopied: false });
  },

  onUidInput(e)      { this.setData({ uid: e.detail.value.trim() }); },
  onNicknameInput(e) { this.setData({ nickname: e.detail.value.trim() }); },
  onPromoCodeInput(e) { this.setData({ promoCode: e.detail.value.trim().toUpperCase() }); },

  // ===== Step 2：提交注册 =====
  async submitRegister() {
    const { uid, nickname, selectedPlatform, inviter, promoCode } = this.data;
    console.log('[Register] submitRegister 被调用', { uid, nickname, selectedPlatform: selectedPlatform?.id, inviter, promoCode });
    
    if (!uid)      { wx.showToast({ title: '请输入平台 UID', icon: 'none' }); return; }
    if (!nickname) { wx.showToast({ title: '请输入昵称', icon: 'none' }); return; }
    if (!selectedPlatform) { wx.showToast({ title: '请先选择平台', icon: 'none' }); return; }

    this.setData({ loading: true });
    try {
      // 获取微信登录 code（真实模式）
      console.log('[Register] 开始获取微信登录code...');
      let loginRes;
      try {
        loginRes = await new Promise((resolve, reject) =>
          wx.login({ success: resolve, fail: reject })
        );
      } catch (loginErr) {
        console.error('[Register] 微信登录失败:', loginErr);
        throw new Error('微信登录失败，请重试');
      }
      console.log('[Register] 获取到code:', loginRes.code ? '成功' : '失败');
      if (!loginRes.code) {
        throw new Error('获取微信登录code失败');
      }

      console.log('[Register] 发送注册请求...', { uid, nickname, platform: selectedPlatform.id });
      let res;
      try {
        res = await app.request({
          url: '/auth/register',
          method: 'POST',
          data: {
            code:     loginRes.code,
            uid,
            nickname,
            platform: selectedPlatform.id,
            inviter:  inviter || wx.getStorageSync('inviter') || '',
            promoCode: promoCode || wx.getStorageSync('promoCode') || '',
            testMode: this.data.testMode
          }
        });
      } catch (requestErr) {
        console.error('[Register] 请求失败:', requestErr);
        throw new Error('网络请求失败: ' + (requestErr.message || '未知错误'));
      }
      
      console.log('[Register] 注册响应:', res);
      console.log('[Register] 响应类型:', typeof res, 'success:', res?.success, 'message:', res?.message);

      if (res && res.success) {
        // 清除之前用户的所有本地数据
        wx.removeStorageSync('apiConfigInputData');
        
        // 保存新用户数据
        wx.setStorageSync('token',    res.token);
        wx.setStorageSync('userInfo', res.user);
        wx.setStorageSync('openid',   res.user.openid);
        app.globalData.token    = res.token;
        app.globalData.userInfo = res.user;
        app.globalData.openid   = res.user.openid;
        
        console.log('[Register] 新用户注册成功:', res.user.nickname, res.user.openid);
        
        // 注册成功后直接跳转到 API 配置页面
        wx.navigateTo({ url: '/pages/api-config/api-config' });
        this.setData({ loading: false });
      } else {
        throw new Error(res.message || '注册失败');
      }
    } catch (e) {
      console.error('[Register] 注册错误:', e);
      this.setData({ loading: false });
      wx.showModal({
        title: '注册失败',
        content: e.message || '请检查网络后重试',
        showCancel: false
      });
    }
  },

  // 切换测试模式（长按页面标题触发）
  toggleTestMode() {
    const newMode = !this.data.testMode;
    this.setData({ testMode: newMode });
    wx.showToast({
      title: newMode ? '已开启测试模式' : '已关闭测试模式',
      icon: 'none',
      duration: 2000
    });
    console.log('[Register] 测试模式:', newMode);
  },

  async reApply() {
    // 显示确认对话框
    const confirm = await new Promise(resolve => {
      wx.showModal({
        title: '清除所有数据',
        content: '这将清除所有登录信息和缓存，像新用户一样重新开始。确定吗？',
        confirmText: '确定清除',
        cancelText: '取消',
        success: res => resolve(res.confirm)
      });
    });
    
    if (!confirm) return;
    
    wx.showLoading({ title: '清除中...' });
    
    try {
      // 清除所有用户相关数据
      wx.removeStorageSync('token');
      wx.removeStorageSync('userInfo');
      wx.removeStorageSync('openid');
      wx.removeStorageSync('apiConfigInputData');
      wx.removeStorageSync('inviter');
      
      // 清除所有可能的缓存数据
      const keys = wx.getStorageInfoSync().keys || [];
      keys.forEach(key => {
        if (key !== 'logs') { // 保留日志
          wx.removeStorageSync(key);
        }
      });
      
      // 清除全局数据
      app.globalData.token = null;
      app.globalData.userInfo = null;
      app.globalData.openid = null;
      app.globalData.apiKeysUpdated = false;
      
      this.setData({ 
        step: 1, 
        selectedplatform: null, 
        uid: '', 
        nickname: '', 
        userStatus: null, 
        linkCopied: false, 
        testMode: false 
      });
      
      wx.hideLoading();
      wx.showToast({ 
        title: '已清除所有数据', 
        icon: 'success',
        duration: 2000
      });
      
      console.log('[Register] 所有数据已清除，现在像新用户一样');
      
    } catch (e) {
      wx.hideLoading();
      wx.showToast({ title: '清除失败', icon: 'none' });
    }
  },

  goHome() {
    wx.switchTab({ url: '/pages/index/index' });
  },

  goToApiConfig() {
    wx.navigateTo({ url: '/pages/api-config/api-config' });
  }
});
