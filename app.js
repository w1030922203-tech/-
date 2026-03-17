App({
  globalData: {
    // ⚠️ 上线前改为你的实际服务器地址（必须 HTTPS）
    // 本地开发服务器地址
    // 使用 IP 地址以便手机和电脑都能访问
    serverUrl: 'http://8.135.17.157/api',
    userInfo:  null,
    openid:    null,
    token:     null,
    apiKeysUpdated: false,
    // 全局实时数据（所有页面共享）
    realtimeData: null,
    realtimeDataTime: 0
  },

  onLaunch() {
    // 启动时检查登录状态
    this.checkLoginStatus();
    
    // 输出网络调试信息
    console.log('[App] 服务器地址:', this.globalData.serverUrl);
    console.log('[App] 测试网络连接...');
    wx.request({
      url: 'http://8.135.17.157/health',
      method: 'GET',
      timeout: 5000,
      success: (res) => {
        console.log('[App] ✅ 服务器连接成功:', res.data);
      },
      fail: (err) => {
        console.error('[App] ❌ 服务器连接失败:', err);
        console.error('[App] 错误详情:', err.errMsg);
      }
    });
  },

  // 检查登录状态，如果 token 无效则清除缓存
  async checkLoginStatus() {
    const token    = wx.getStorageSync('token');
    const userInfo = wx.getStorageSync('userInfo');
    const openid   = wx.getStorageSync('openid');
    
    if (!token) {
      console.log('[App] 无 token，视为新用户');
      this.clearAllCache();
      return;
    }
    
    // 有 token，先恢复用户数据（避免网络问题导致无法登录）
    this.globalData.token    = token;
    this.globalData.userInfo = userInfo;
    this.globalData.openid   = openid;
    console.log('[App] 已恢复登录状态:', userInfo?.nickname);
  },

  // 清除所有缓存
  clearAllCache() {
    try {
      const keys = wx.getStorageInfoSync().keys || [];
      keys.forEach(key => {
        if (key !== 'logs') {
          wx.removeStorageSync(key);
        }
      });
      this.globalData.token = null;
      this.globalData.userInfo = null;
      this.globalData.openid = null;
      this.globalData.realtimeData = null;
      this.globalData.realtimeDataTime = 0;
      console.log('[App] 所有缓存已清除，现在像新用户一样');
    } catch (e) {
      console.error('[App] 清除缓存失败:', e);
    }
  },

  // 获取全局实时数据（只在第一次或强制刷新时才请求）
  async getRealtimeData(forceRefresh = false) {
    // 如果数据存在（2 分钟内），直接返回缓存
    const now = Date.now();
    if (this.globalData.realtimeData && (now - this.globalData.realtimeDataTime) < 120000) {
      if (!forceRefresh) {
        console.log('[App] 使用缓存的实时数据');
      } else {
        console.log('[App] 使用缓存的实时数据（2 分钟内，不重复请求）');
      }
      return this.globalData.realtimeData;
    }
    
    // 第一次使用或强制刷新时，请求新数据
    console.log(forceRefresh ? '[App] 强制刷新实时数据' : '[App] 首次请求实时数据');
    const data = await this.request({ url: '/assets/realtime' });
    if (data && data.success) {
      this.globalData.realtimeData = data;
      this.globalData.realtimeDataTime = now;
      console.log('[App] 实时数据已更新');
    }
    return data;
  },

  // 更新全局实时数据
  updateRealtimeData(data) {
    this.globalData.realtimeData = data;
    this.globalData.realtimeDataTime = Date.now();
    console.log('[App] 实时数据已手动更新');
  },

  // 统一请求封装
  request(options) {
    const token = wx.getStorageSync('token');
    return new Promise((resolve, reject) => {
      const fullUrl = `${this.globalData.serverUrl}${options.url}`;
      console.log('[Request] 开始请求:', fullUrl);
      console.log('[Request] Token:', token ? '存在' : '不存在');
      
      wx.request({
        url:    fullUrl,
        method: options.method || 'GET',
        data:   options.data   || {},
        header: {
          'Content-Type':  'application/json',
          'Authorization': token ? `Bearer ${token}` : ''
        },
        timeout: 30000, // 30 秒超时
        success: (res) => {
          console.log('[Request] 响应成功:', fullUrl, res.statusCode);
          if (res.statusCode === 401) {
            wx.removeStorageSync('token');
            wx.removeStorageSync('userInfo');
            this.globalData.token    = null;
            this.globalData.userInfo = null;
            // 不再强制跳转，让页面自己处理
            // wx.reLaunch({ url: '/pages/register/register' });
            resolve(res.data); // 返回数据让页面处理
            return;
          }
          resolve(res.data);
        },
        fail: (err) => {
          console.error('[Request] 网络错误:', options.url);
          console.error('[Request] 错误详情:', err);
          console.error('[Request] 错误消息:', err.errMsg);
          // 如果是超时或连接错误，尝试重试一次
          if (err.errMsg && (err.errMsg.includes('timeout') || err.errMsg.includes('fail'))) {
            console.log('[Request] 尝试重试...');
            setTimeout(() => {
              wx.request({
                url:    fullUrl,
                method: options.method || 'GET',
                data:   options.data   || {},
                header: {
                  'Content-Type':  'application/json',
                  'Authorization': token ? `Bearer ${token}` : ''
                },
                timeout: 30000,
                success: (res2) => {
                  if (res2.statusCode === 401) {
                    wx.removeStorageSync('token');
                    wx.removeStorageSync('userInfo');
                    this.globalData.token    = null;
                    this.globalData.userInfo = null;
                    // 不再强制跳转，让页面自己处理
                    // wx.reLaunch({ url: '/pages/register/register' });
                    resolve(res2.data); // 返回数据让页面处理
                    return;
                  }
                  console.log('[Request] 重试成功:', fullUrl);
                  resolve(res2.data);
                },
                fail: (err2) => {
                  console.error('[Request] 重试失败:', fullUrl);
                  console.error('[Request] 重试错误详情:', err2);
                  reject(err2);
                }
              });
            }, 1000);
          } else {
            reject(err);
          }
        }
      });
    });
  }
});
