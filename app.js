App({
  globalData: {
    serverUrl: 'https://hhghg.exiaztv.cn/api',
    userInfo:  null,
    openid:    null,
    token:     null,
    apiKeysUpdated: false,
    realtimeData: null,
    realtimeDataTime: 0,
    userHoldingsCache: new Map(),
    holdingsCacheTime: 0,
    holdingsCacheTTL: 30000
  },

  onLaunch() {
    this.checkLoginStatus();
    console.log('[App] 服务器地址:', this.globalData.serverUrl);
  },

  updateUserInfo(userInfo) {
    this.globalData.userInfo = userInfo;
    wx.setStorageSync('userInfo', userInfo);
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

  // 获取全局实时数据（统一从 /ranking/my-data 获取，唯一数据源）
  async getRealtimeData(forceRefresh = false) {
    const now = Date.now();
    
    // 强制刷新时，清除缓存并重新请求
    if (forceRefresh) {
      console.log('[App] 强制刷新实时数据');
      this.globalData.realtimeData = null;
      this.globalData.realtimeDataTime = 0;
    }
    
    // 如果数据存在（5 分钟内），直接返回缓存
    if (this.globalData.realtimeData && (now - this.globalData.realtimeDataTime) < 300000) {
      console.log('[App] 使用缓存的实时数据');
      return this.globalData.realtimeData;
    }
    
    // 请求新数据（从 /ranking/my-data 获取，包含 holdings）
    console.log('[App] 请求新的实时数据（从排行榜接口）');
    const data = await this.request({ url: '/ranking/my-data' });
    if (data && data.success) {
      this.globalData.realtimeData = data;
      this.globalData.realtimeDataTime = now;
      console.log('[App] 实时数据已更新，holdings:', data.holdings?.length || 0);
    }
    return data;
  },

  // 更新全局实时数据（排行榜调用）
  updateRealtimeData(data) {
    this.globalData.realtimeData = data;
    this.globalData.realtimeDataTime = Date.now();
    console.log('[App] 实时数据已手动更新');
  },

  // 获取用户持仓数据（带缓存）
  async getUserHoldings(userId, forceRefresh = false) {
    const now = Date.now();
    const cacheKey = userId || 'my';
    const cached = this.globalData.userHoldingsCache.get(cacheKey);
    
    // 如果不强制刷新且有缓存（30 秒内），直接返回
    if (!forceRefresh && cached && (now - cached.time) < this.globalData.holdingsCacheTTL) {
      console.log(`[App] 使用缓存的持仓数据：${cacheKey}`);
      return cached.data;
    }
    
    // 请求新数据
    console.log(`[App] 请求新的持仓数据：${cacheKey}, forceRefresh: ${forceRefresh}`);
    const url = userId ? `/assets/user-realtime/${userId}` : '/assets/realtime';
    const data = await this.request({ url });
    
    if (data && data.success) {
      // 更新缓存
      this.globalData.userHoldingsCache.set(cacheKey, {
        data,
        time: now
      });
      this.globalData.holdingsCacheTime = now;
      console.log(`[App] 持仓数据缓存已更新：${cacheKey}, holdings count: ${data.holdings?.length || 0}`);
      
      // 如果是自己的数据，同时更新全局实时数据
      if (!userId) {
        this.globalData.realtimeData = data;
        this.globalData.realtimeDataTime = now;
      }
    }
    
    return data;
  },

  // 清除持仓缓存
  clearHoldingsCache(userId) {
    const cacheKey = userId || 'my';
    this.globalData.userHoldingsCache.delete(cacheKey);
    console.log(`[App] 已清除持仓缓存：${cacheKey}`);
  },

  // 清除所有持仓缓存
  clearAllHoldingsCache() {
    this.globalData.userHoldingsCache.clear();
    console.log('[App] 已清除所有持仓缓存');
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
        timeout: 60000,
        success: (res) => {
          console.log('[Request] 响应成功:', fullUrl, res.statusCode);
          if (res.statusCode === 401) {
            wx.removeStorageSync('token');
            wx.removeStorageSync('userInfo');
            this.globalData.token    = null;
            this.globalData.userInfo = null;
            resolve(res.data);
            return;
          }
          resolve(res.data);
        },
        fail: (err) => {
          console.error('[Request] 网络错误:', options.url);
          console.error('[Request] 错误详情:', err);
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
                timeout: 60000,
                success: (res2) => {
                  if (res2.statusCode === 401) {
                    wx.removeStorageSync('token');
                    wx.removeStorageSync('userInfo');
                    this.globalData.token    = null;
                    this.globalData.userInfo = null;
                    resolve(res2.data);
                    return;
                  }
                  console.log('[Request] 重试成功:', fullUrl);
                  resolve(res2.data);
                },
                fail: (err2) => {
                  console.error('[Request] 重试失败:', fullUrl);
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
