// api-config.js
const app = getApp();

Page({
  data: {
    userStatus: null,
    platforms: [
      { id:'binance', name:'bian', icon:'/images/bian.png', needPassphrase:false, connected:false, expanded:false, apiKey:'', secretKey:'', passphrase:'' },
      { id:'okx', name:'ouyi', icon:'/images/ouyi.png', needPassphrase:true,  connected:false, expanded:false, apiKey:'', secretKey:'', passphrase:'' },
      { id:'huobi', name:'huobi', icon:'/images/huobi.png', needPassphrase:false, connected:false, expanded:false, apiKey:'', secretKey:'', passphrase:'' },
      { id:'gate', name:'gate', icon:'/images/gate.png', needPassphrase:true,  connected:false, expanded:false, apiKey:'', secretKey:'', passphrase:'' }
    ],
    testing: {}
  },

  onLoad()  { 
    this.init(); 
  },
  onShow()  { 
    this.restoreInputData();
  },
  onHide() {
    this.saveInputData();
  },

  togglePlatform(e) {
    const id = e.currentTarget.dataset.id;
    const platforms = this.data.platforms.map(p => {
      if (p.id === id) {
        return { ...p, expanded: !p.expanded };
      }
      return { ...p, expanded: false };
    });
    this.setData({ platforms });
  },

  async init() {
    const token    = wx.getStorageSync('token');
    const userInfo = wx.getStorageSync('userInfo');

    if (!token) {
      wx.redirectTo({ url: '/pages/register/register' });
      return;
    }

    this.setData({ userStatus: userInfo?.status || 'pending' });

    try {
      const res = await app.request({ url: '/api-config/list' });
      const saved = res.configs || {};
      
      // 检查是否有本地保存的输入数据
      const localInputData = wx.getStorageSync('apiConfigInputData') || {};
      
      const platforms = this.data.platforms.map(ex => {
        // 如果有本地输入数据，优先使用本地数据
        const localData = localInputData[ex.id];
        if (localData && localData.apiKey) {
          return {
            ...ex,
            connected: !!saved[ex.id],
            apiKey: localData.apiKey,
            secretKey: localData.secretKey || '',
            passphrase: localData.passphrase || ''
          };
        }
        
        // 否则使用服务器数据（加密显示）
        return {
          ...ex,
          connected: !!saved[ex.id],
          apiKey:    saved[ex.id] ? '••••••••' + (saved[ex.id].apiKey || '').slice(-4) : '',
          secretKey: saved[ex.id] ? '••••••••' : '',
          passphrase:saved[ex.id] ? '••••••••' : ''
        };
      });
      this.setData({ platforms });
    } catch (e) {}
  },

  onInput(e) {
    const { id, field } = e.currentTarget.dataset;
    const platforms = this.data.platforms.map(ex =>
      ex.id === id ? { ...ex, [field]: e.detail.value } : ex
    );
    this.setData({ platforms });
    // 实时保存输入数据
    this.saveInputData();
  },

  // 保存输入数据到本地存储
  saveInputData() {
    const inputData = {};
    this.data.platforms.forEach(ex => {
      // 只保存未加密的输入数据（非••••••••格式）
      if (ex.apiKey && !ex.apiKey.startsWith('••••••••')) {
        inputData[ex.id] = {
          apiKey: ex.apiKey,
          secretKey: ex.secretKey && !ex.secretKey.startsWith('••••••••') ? ex.secretKey : '',
          passphrase: ex.passphrase && !ex.passphrase.startsWith('••••••••') ? ex.passphrase : ''
        };
      }
    });
    wx.setStorageSync('apiConfigInputData', inputData);
  },

  // 从本地存储恢复输入数据
  restoreInputData() {
    const savedData = wx.getStorageSync('apiConfigInputData') || {};
    const platforms = this.data.platforms.map(ex => {
      const saved = savedData[ex.id];
      if (saved) {
        // 如果已有保存的数据，且当前显示的是加密数据，则恢复真实数据
        return {
          ...ex,
          apiKey: ex.apiKey.startsWith('••••••••') ? saved.apiKey : ex.apiKey,
          secretKey: ex.secretKey.startsWith('••••••••') ? saved.secretKey : ex.secretKey,
          passphrase: ex.passphrase.startsWith('••••••••') ? saved.passphrase : ex.passphrase
        };
      }
      return ex;
    });
    this.setData({ platforms });
  },

  async testConnection(e) {
    const id = e.currentTarget.dataset.id;
    const ex = this.data.platforms.find(x => x.id === id);
    if (!ex.apiKey || !ex.secretKey) {
      wx.showToast({ title: '请先填写 API Key', icon: 'none' }); return;
    }
    this.setData({ [`testing.${id}`]: true });
    try {
      const res = await app.request({
        url: '/api-config/test', method: 'POST',
        data: { platform: id, apiKey: ex.apiKey, secretKey: ex.secretKey, passphrase: ex.passphrase }
      });
      wx.showModal({
        title: res.success ? '✅ 连接成功' : '❌ 连接失败',
        content: res.message || (res.success ? '已成功连接到平台' : '请检查API Key是否正确'),
        showCancel: false
      });
    } catch (e) {
      wx.showToast({ title: '网络错误', icon: 'none' });
    } finally {
      this.setData({ [`testing.${id}`]: false });
    }
  },

  async saveApiKey(e) {
    const id = e.currentTarget.dataset.id;
    const ex = this.data.platforms.find(x => x.id === id);
    if (!ex.apiKey || ex.apiKey.startsWith('••••')) {
      wx.showToast({ title: '请输入新的 API Key', icon: 'none' }); return;
    }
    try {
      const res = await app.request({
        url: '/api-config/save', method: 'POST',
        data: { platform: id, apiKey: ex.apiKey, secretKey: ex.secretKey, passphrase: ex.passphrase || '' }
      });
      if (res.success) {
        // 清除本地保存的输入数据
        wx.removeStorageSync('apiConfigInputData');
        
        // 确保 globalData 同步
        const userInfo = wx.getStorageSync('userInfo');
        const token = wx.getStorageSync('token');
        if (userInfo && token) {
          app.globalData.userInfo = userInfo;
          app.globalData.token = token;
          app.globalData.openid = userInfo.openid;
        }
        
        app.globalData.apiKeysUpdated = true;
        
        wx.showToast({ title: '保存成功', icon: 'success' });
        wx.switchTab({ url: '/pages/index/index' });
      }
    } catch (e) {
      wx.showToast({ title: '保存失败，请重试', icon: 'none' });
    }
  },

  async deleteApiKey(e) {
    const id = e.currentTarget.dataset.id;
    const m  = await new Promise(resolve => wx.showModal({
      title: '确认删除', content: '删除后该平台不再计入收益统计',
      confirmColor: '#ef4444', success: resolve
    }));
    if (!m.confirm) return;
    try {
      await app.request({ url: `/api-config/delete/${id}`, method: 'DELETE' });
      const platforms = this.data.platforms.map(x =>
        x.id === id ? { ...x, connected: false, apiKey:'', secretKey:'', passphrase:'' } : x
      );
      this.setData({ platforms });
      wx.showToast({ title: '已删除', icon: 'success' });
    } catch (e) {
      wx.showToast({ title: '操作失败', icon: 'none' });
    }
  },

  showApiGuide() {
    wx.showModal({
      title: '🔒 API 权限说明',
      content: '请仅开启【只读/查询】权限\n\n✅ 需要：账户信息、余额查看\n❌ 不需要：提币、交易、充值\n\n平台只读取您的资产余额，不进行任何交易操作。',
      showCancel: false
    });
  },

  goRegister() { wx.redirectTo({ url: '/pages/register/register' }); }
});
