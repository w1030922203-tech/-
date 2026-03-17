// api-config.js
const app = getApp();

Page({
  data: {
    userStatus: null,
    exchanges: [
      { id:'binance', name:'Binance', icon:'/images/binance.png', needPassphrase:false, connected:false, apiKey:'', secretKey:'', passphrase:'' },
      { id:'okx',     name:'OKX',       icon:'/images/okx.png',     needPassphrase:true,  connected:false, apiKey:'', secretKey:'', passphrase:'' },
      { id:'huobi',   name:'HTX',       icon:'/images/huobi.png',   needPassphrase:false, connected:false, apiKey:'', secretKey:'', passphrase:'' },
      { id:'gate',    name:'Gate.io',   icon:'/images/gate.png',    needPassphrase:true,  connected:false, apiKey:'', secretKey:'', passphrase:'' }
    ],
    testing: {}
  },

  onLoad()  { 
    this.init(); 
  },
  onShow()  { 
    // 页面显示时恢复输入数据（不从服务器重新加载，避免覆盖用户输入）
    this.restoreInputData();
  },
  onHide() {
    // 页面隐藏时保存输入数据
    this.saveInputData();
  },

  async init() {
    const token    = wx.getStorageSync('token');
    const userInfo = wx.getStorageSync('userInfo');

    if (!token) {
      wx.redirectTo({ url: '/pages/register/register' });
      return;
    }

    this.setData({ userStatus: userInfo?.status || 'pending' });
    if (userInfo?.status !== 'approved') return;

    try {
      const res = await app.request({ url: '/api-config/list' });
      const saved = res.configs || {};
      
      // 检查是否有本地保存的输入数据
      const localInputData = wx.getStorageSync('apiConfigInputData') || {};
      
      const exchanges = this.data.exchanges.map(ex => {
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
      this.setData({ exchanges });
    } catch (e) {}
  },

  onInput(e) {
    const { id, field } = e.currentTarget.dataset;
    const exchanges = this.data.exchanges.map(ex =>
      ex.id === id ? { ...ex, [field]: e.detail.value } : ex
    );
    this.setData({ exchanges });
    // 实时保存输入数据
    this.saveInputData();
  },

  // 保存输入数据到本地存储
  saveInputData() {
    const inputData = {};
    this.data.exchanges.forEach(ex => {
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
    const exchanges = this.data.exchanges.map(ex => {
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
    this.setData({ exchanges });
  },

  async testConnection(e) {
    const id = e.currentTarget.dataset.id;
    const ex = this.data.exchanges.find(x => x.id === id);
    if (!ex.apiKey || !ex.secretKey) {
      wx.showToast({ title: '请先填写 API Key', icon: 'none' }); return;
    }
    this.setData({ [`testing.${id}`]: true });
    try {
      const res = await app.request({
        url: '/api-config/test', method: 'POST',
        data: { exchange: id, apiKey: ex.apiKey, secretKey: ex.secretKey, passphrase: ex.passphrase }
      });
      wx.showModal({
        title: res.success ? '✅ 连接成功' : '❌ 连接失败',
        content: res.message || (res.success ? '已成功连接到交易所' : '请检查API Key是否正确'),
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
    const ex = this.data.exchanges.find(x => x.id === id);
    if (!ex.apiKey || ex.apiKey.startsWith('••••')) {
      wx.showToast({ title: '请输入新的 API Key', icon: 'none' }); return;
    }
    try {
      const res = await app.request({
        url: '/api-config/save', method: 'POST',
        data: { exchange: id, apiKey: ex.apiKey, secretKey: ex.secretKey, passphrase: ex.passphrase || '' }
      });
      if (res.success) {
        // 清除本地保存的输入数据
        wx.removeStorageSync('apiConfigInputData');
        
        // 立即跳转到首页
        wx.switchTab({ url: '/pages/index/index' });
        
        // 在首页显示保存成功提示
        wx.showToast({ title: 'API配置保存成功', icon: 'success' });
        
        app.globalData.apiKeysUpdated = true;
        const exchanges = this.data.exchanges.map(x =>
          x.id === id ? { ...x, connected: true } : x
        );
        this.setData({ exchanges });
      }
    } catch (e) {
      wx.showToast({ title: '保存失败，请重试', icon: 'none' });
    }
  },

  async deleteApiKey(e) {
    const id = e.currentTarget.dataset.id;
    const m  = await new Promise(resolve => wx.showModal({
      title: '确认删除', content: '删除后该交易所不再计入收益统计',
      confirmColor: '#ef4444', success: resolve
    }));
    if (!m.confirm) return;
    try {
      await app.request({ url: `/api-config/delete/${id}`, method: 'DELETE' });
      const exchanges = this.data.exchanges.map(x =>
        x.id === id ? { ...x, connected: false, apiKey:'', secretKey:'', passphrase:'' } : x
      );
      this.setData({ exchanges });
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
