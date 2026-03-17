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
    currentConfig: null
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
    this.setData({ activeTab: tab, currentConfig: this.data.tabConfig[tab], rankingList:[], page: 1, hasMore: true });
    this.load(true);
    this.loadMyRank();
  },
  async load(reset = false) {
    if (this.data.loading) return;
    this.setData({ loading: true });
    try {
      // 获取所有用户的实时数据（与 /api/assets/realtime 使用相同的计算逻辑）
      const res = await app.request({ 
        url: '/ranking/realtime-list',
        method: 'GET',
        data: { 
          type: this.data.activeTab
        }
      });
      
      console.log('[Ranking] 接口返回数据:', res);
      
      if (res && res.list) {
        const listWithRealtimeData = res.list.map(item => ({
          ...item,
          rate: parseFloat(item.rate || 0).toFixed(2),
          totalAssets: parseFloat(item.totalAssets || 0).toFixed(2)
        }));
        
        console.log('[Ranking] 处理后的数据:', listWithRealtimeData);
        console.log('[Ranking] 列表长度:', listWithRealtimeData.length);
        
        this.setData({
          rankingList: reset ? listWithRealtimeData : [...this.data.rankingList, ...listWithRealtimeData],
          page: 2,
          hasMore: false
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
    
    // 等待排行榜列表加载完成，直接从列表中查找自己的数据
    const waitForList = () => {
      return new Promise((resolve) => {
        const check = () => {
          if (this.data.rankingList && this.data.rankingList.length > 0) {
            resolve();
          } else {
            setTimeout(check, 100);
          }
        };
        setTimeout(check, 500); // 最多等 5 秒
      });
    };
    
    try {
      await waitForList();
      
      // 从排行榜列表中查找自己的数据
      const myData = this.data.rankingList.find(item => item.isMe);
      
      if (myData) {
        const formattedMyRank = {
          rank: myData.rank,
          rate: myData.rate,
          totalAssets: myData.totalAssets,
          monthRate: myData.monthRate,
          yearRate: myData.yearRate,
          totalRate: myData.totalRate,
          qualified: myData.qualified,
          days: myData.days
        };
        this.setData({ myRank: formattedMyRank });
      }
    } catch (e) {}
  },
  onReachBottom() { this.load(false); },
  onPullDownRefresh() { this.load(true).then(() => wx.stopPullDownRefresh()); },
  viewUser(e) {
    const tab = this.data.activeTab;
    wx.navigateTo({ url: `/pages/user-detail/user-detail?userId=${e.currentTarget.dataset.userid}&tab=${tab}` });
  }
});