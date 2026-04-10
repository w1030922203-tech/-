const app = getApp();
Page({
  data: {
    activeTab: 'month', rankingList: [], myRank: null,
    loading: false, page: 1, hasMore: true,
    tabConfig: {
      month: { name: '月榜', desc: '本月数据走势排名', rule: '≥25 天有奖励资格', prizes:['1000 积分', '500 积分', '200 积分'], minDays: 25 },
      year: { name: '年榜', desc: '年度数据走势排名', rule: '≥250 天有奖励资格', prizes:['10000 积分', '5000 积分', '2000 积分'], minDays: 250 },
      total: { name: '总榜', desc: '历史总数据走势排名', rule: '永久不清零，无天数限制', prizes:[], minDays: 0 }
    },
    currentConfig: null,
    cache: { month: null, year: null, total: null },
    cacheTime: { month: 0, year: 0, total: 0 }
  },
  onLoad() {
    this.setData({ currentConfig: this.data.tabConfig.month });
    this.load(true);
  },
  onShow() {
    this.loadMyRank();
  },
  switchTab(e) {
    const tab = e.currentTarget.dataset.tab;
    if (tab === this.data.activeTab) return;
    this.setData({ activeTab: tab, currentConfig: this.data.tabConfig[tab] });
    this.load(true);
    this.loadMyRank();
  },
  async load(reset = false) {
    if (this.data.loading) return;
    
    const tab = this.data.activeTab;
    const now = Date.now();
    const CACHE_TTL = 60000;
    
    if (!reset && this.data.cache[tab] && (now - this.data.cacheTime[tab]) < CACHE_TTL) {
      console.log('[Ranking] 使用缓存数据:', tab);
      this.setData({ rankingList: this.data.cache[tab] });
      return;
    }
    
    this.setData({ loading: true });
    try {
      const res = await app.request({ 
        url: '/ranking/realtime-list',
        method: 'GET',
        data: { 
          period: tab
        }
      });
      
      console.log('[Ranking] 接口返回数据:', res);
      
      if (res && res.list) {
        const listWithRealtimeData = res.list.map(item => ({
          ...item,
          rate: parseFloat(item.rate || 0).toFixed(2),
          totalPoints: parseFloat(item.totalPoints || 0).toFixed(2)
        }));
        
        console.log('[Ranking] 处理后的数据:', listWithRealtimeData);
        
        const cache = this.data.cache;
        const cacheTime = this.data.cacheTime;
        cache[tab] = listWithRealtimeData;
        cacheTime[tab] = now;
        
        this.setData({
          rankingList: listWithRealtimeData,
          page: 2,
          hasMore: false,
          cache,
          cacheTime
        });
      }
    } catch (e) {
      console.error('[Ranking] 加载失败:', e);
      wx.showToast({ title: '加载失败', icon: 'none' });
    } finally {
      this.setData({ loading: false });
    }
  },

  async loadMyRank() {
    if (!wx.getStorageSync('token')) return;
    
    try {
      const rt = await getApp().getRealtimeData(false);
      console.log('[Ranking] loadMyRank 全局缓存数据:', rt);
      
      if (rt && rt.success) {
        const activeTab = this.data.activeTab;
        const rateField = activeTab === 'month' ? 'monthRate' : activeTab === 'year' ? 'yearRate' : 'totalRate';
        const daysField = activeTab === 'month' ? 'monthDays' : activeTab === 'year' ? 'yearDays' : 'totalDays';
        const minDays = activeTab === 'month' ? 25 : activeTab === 'year' ? 250 : 0;
        
        // 从排行榜列表中查找自己的排名
        const myData = this.data.rankingList ? this.data.rankingList.find(item => item.isMe) : null;
        
        // 收益率从全局缓存读取（保证与其他页面一致）
        const currentRate = parseFloat(rt[rateField]) || 0;
        
        const formattedMyRank = {
          rank: myData ? myData.rank : '--',
          rate: currentRate.toFixed(2),
          totalPoints: parseFloat(rt.totalPoints || 0).toFixed(2),
          monthRate: parseFloat(rt.monthRate || 0).toFixed(2),
          yearRate: parseFloat(rt.yearRate || 0).toFixed(2),
          totalRate: parseFloat(rt.totalRate || 0).toFixed(2),
          qualified: (rt[daysField] || 0) >= minDays,
          days: rt[daysField] || 0
        };
        console.log('[Ranking] myRank 数据:', formattedMyRank);
        this.setData({ myRank: formattedMyRank });
      }
    } catch (e) {
      console.error('[Ranking] loadMyRank 错误:', e);
    }
  },
  onReachBottom() { this.load(false); },
  onPullDownRefresh() { 
    // 先更新全局缓存，再刷新排行榜
    getApp().getRealtimeData(true).then(() => {
      this.load(true).then(() => wx.stopPullDownRefresh());
    });
  },
  viewUser(e) {
    const tab = this.data.activeTab;
    wx.navigateTo({ url: `/pages/user-detail/user-detail?userId=${e.currentTarget.dataset.userid}&tab=${tab}` });
  }
});