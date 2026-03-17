import * as echarts from '../../components/ec-canvas/echarts';

const app = getApp();

// 辅助函数：将 Hex 颜色转为带有透明度的 Rgba 颜色
function hexToRgba(hex, alpha) {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

Page({
  data: {
    userId: '', userInfo: null, rankInfo: null, isFollowing: false,
    privacyLevel: 'public', canViewAssets: true,
    // 资产
    assetsLoading: false,
    totalAssets: '0', profitAmount: '0', profitRate: '0',
    monthRate: '0', yearRate: '0', totalRate: '0',
    holdings: [], filteredHoldings: [],
    contractHoldings: [], contractBalance: 0,
    spotHoldings: [], exchanges: [],
    // 图表
    chartData: [], chartSummary: null,
    activeRange: '30d', hoverPoint: null,
    // ECharts 延迟加载配置
    ec: {
      lazyLoad: true
    },
    // 发言
    comments: [], myComment: '', postLoading: false,
    // 榜单类型
    rankingTab: 'month'
  },

  onLoad(o) {
    this.chartInstance = null;
    this.setData({ userId: o.userId, rankingTab: o.tab || 'month' });
    this.loadUser();
  },

  async loadUser() {
    try {
      const infoRes = await app.request({ url: `/user/public/${this.data.userId}` });
      const canView = (infoRes.user?.privacyLevel || 'public') !== 'private';
      
      // 从全局实时数据获取排名（所有页面共享）
      const realtimeData = await getApp().getRealtimeData();
      let rankInfo = { monthRank: 0, rate: 0, totalAssets: 0, monthDays: 0 };
      if (realtimeData && realtimeData.success && realtimeData.rankings) {
        // 根据榜单类型获取不同的排名
        const tab = this.data.rankingTab;
        let rankingKey;
        
        if (tab === 'year') {
          rankingKey = 'yearRankings';
        } else if (tab === 'total') {
          rankingKey = 'totalRankings';
        } else { // month
          rankingKey = 'monthRankings';
        }
        
        // 在排行榜数据中查找该用户
        const userRanking = realtimeData.rankings[rankingKey]?.find(r => r.userId === this.data.userId);
        if (userRanking) {
          rankInfo = {
            monthRank: userRanking.rank || 0,
            rate: userRanking.rate,
            totalAssets: userRanking.totalAssets,
            monthDays: userRanking.days || 0
          };
        }
      }
      
      this.setData({
        userInfo:      infoRes.user,
        isFollowing:   infoRes.isFollowing || false,
        privacyLevel:  infoRes.user?.privacyLevel || 'public',
        canViewAssets: canView,
        rankInfo:      rankInfo
      });
      if (canView) this.loadAssets();
      this.loadComments();
    } catch (e) {
      wx.showToast({ title: '加载失败', icon: 'none' });
    }
  },

  async loadAssets() {
    this.setData({ assetsLoading: true });
    try {
      // 使用全局实时数据（所有页面共享）
      const rt = await getApp().getRealtimeData();
      
      if (rt && rt.success) {
        const raw = rt.holdings || [];
        const contractH = raw.filter(h => h.account === 'futures' || h.account === 'contract');
        const spotH     = raw.filter(h => !h.account || h.account === 'spot' || h.account === 'earn');

        // 合约权益余额（空仓时）
        const balanceEntry = contractH.find(h => h.side === 'NONE');
        const contractBalance = balanceEntry ? parseFloat(balanceEntry.valueUSDT || 0).toFixed(2) : 0;
        // 过滤掉 USDT 和 side 为 NONE 的持仓，只显示真正的合约开仓
        const realContractH = contractH.filter(h => h.side !== 'NONE' && h.symbol !== 'USDT');
        
        this.setData({
          totalAssets:      parseFloat(rt.totalAssets  || 0).toFixed(2),
          profitAmount:     parseFloat(rt.profitAmount || 0).toFixed(2),
          profitRate:       parseFloat(rt.profitRate   || 0).toFixed(2),
          monthRate:        parseFloat(rt.monthRate    || 0).toFixed(2),
          yearRate:         parseFloat(rt.yearRate     || 0).toFixed(2),
          totalRate:        parseFloat(rt.totalRate    || 0).toFixed(2),
          holdings:         raw,
          contractHoldings: realContractH.map(h => ({ 
            ...h, 
            symbolName: h.symbol.replace('USDT', ''),
            symbolLower: (h.symbol || 'default').toLowerCase().replace('usdt', '') || 'default',
            pnlRate: parseFloat(h.roe || h.pnlRate || 0).toFixed(2),
            pnlAmt: parseFloat(h.unrealizedProfit || h.pnlAmt || h.pnlAmount || 0).toFixed(2),
            entryPrice: parseFloat(h.entryPrice || 0).toFixed(2),
            markPrice: parseFloat(h.markPrice || 0).toFixed(2),
            notionalValue: parseFloat(h.notionalValue || h.valueUSDT || 0).toFixed(2),
            leverage: h.leverage || '1',
            accountLabel: h.account === 'spot' ? '现货' : h.account === 'earn' ? '理财' : ''
          })),
          contractBalance,
          spotHoldings:     spotH.map(h => ({ ...h, symbolName: h.symbol.replace('USDT', ''), symbolLower: (h.symbol || 'default').toLowerCase().replace('usdt', '') || 'default' }))
        });
        
        // 使用实时数据渲染图表
        this._updateChart(rt);
      }
    } catch (e) {
      console.error('[UserDetail] loadAssets:', e);
    } finally {
      this.setData({ assetsLoading: false });
    }
  },
  
  // 将快照数据转换为图表数据（与"我的资产"页面一致）
  _convertSnapshotsToChartData(snapshots, range) {
    if (!snapshots || !snapshots.length) return [];
    
    // 根据时间范围筛选数据
    const now = new Date();
    let days = 30; // 默认30天
    if (range === '7d') days = 7;
    else if (range === '90d') days = 90;
    else if (range === '1y') days = 365;
    
    const cutoff = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
    
    // 筛选并排序数据
    const filtered = snapshots
      .filter(s => new Date(s.date) >= cutoff)
      .sort((a, b) => new Date(a.date) - new Date(b.date));
    
    // 转换为图表格式
    return filtered.map(s => ({
      date: s.date,
      label: s.date.slice(5), // MM-DD
      rate: s.cumRate || 0
    }));
  },

  _updateChart(rt) {
    console.log('[UserDetail] _updateChart 被调用，totalRate:', rt.totalRate);
    // 使用实时数据生成图表（从 0 开始到当前收益率）
    const now = new Date();
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    
    // 格式化日期为 M.D 格式
    const formatDate = (date) => {
      return (date.getMonth() + 1) + '.' + date.getDate();
    };
    
    const yesterdayStr = formatDate(yesterday);
    const todayStr = formatDate(now);
    const fullDateStr = now.getFullYear() + '-' + 
      String(now.getMonth() + 1).padStart(2, '0') + '-' + 
      String(now.getDate()).padStart(2, '0');
    
    // 创建两个点：起点（昨天，0%）和终点（今天，当前收益率）
    const currentRate = parseFloat(rt.totalRate || 0);
    const chartData = [
      {
        date: fullDateStr, label: yesterdayStr,
        assets: parseFloat(rt.totalAssets || 0).toFixed(2), rate: 0 
      },
      {
        date: fullDateStr, label: todayStr,
        assets: parseFloat(rt.totalAssets || 0).toFixed(2), rate: currentRate
      }
    ];
    console.log('[UserDetail] 图表数据:', chartData);
    this.processChart(chartData, rt.totalRate);
  },

  // 整理数据，并触发 ECharts 渲染 (已加入安全延迟)
  processChart(data, totalRate) {
    console.log('[UserDetail] processChart 被调用，data:', data);
    if (!data || !data.length) { 
      this.setData({ chartData:[], chartSummary: null }); 
      return; 
    }
    const rates = data.map(d => {
      const val = parseFloat(d.rate);
      return isNaN(val) ? 0 : val; // 增加容错，防止 NaN 搞崩 Echarts
    });
    const rate = totalRate !== undefined ? totalRate : parseFloat(this.data.totalRate || 0);
    const summary = {
      change:  (+rate).toFixed(2),
      maxRate: Math.max(...rates).toFixed(2),
      minRate: Math.min(...rates).toFixed(2),
      days:    data.length
    };
    
    // 1. 先触发试图更新，让 ec-canvas 节点被挂载
    this.setData({ chartData: data, chartSummary: summary });

    // 2. [核心修复] 给微信原生组件 400 毫秒的缓冲时间，防止页面 Route 期间执行绘画导致崩溃
    setTimeout(() => {
      if (!this || !this.selectComponent) return; // 容错：假如用户手速极快已经退出了该页面
      console.log('[UserDetail] 准备调用 initOrUpdateChart');
      this.initOrUpdateChart(data, rate);
    }, 400); 
  },

  // === ECharts 图表初始化核心 ===
  initOrUpdateChart(data, currentTotalRate) {
    console.log('[UserDetail] initOrUpdateChart 被调用');
    const component = this.selectComponent('#mychart-dom-line');
    if (!component) {
      console.error('[UserDetail] 找不到 ec-canvas 组件');
      return;
    }
    console.log('[UserDetail] 找到 ec-canvas 组件');

    const xData = data.map(item => item.label);
    const yData = data.map(item => {
      const val = parseFloat(item.rate);
      return isNaN(val) ? 0 : val;
    });
    
    const isUp = currentTotalRate >= 0;
    const themeColor = isUp ? '#10b981' : '#ef4444'; 
    console.log('[UserDetail] xData:', xData, 'yData:', yData, 'themeColor:', themeColor);

    const option = this.getChartOption(xData, yData, themeColor);

    if (this.chartInstance) {
      console.log('[UserDetail] 更新现有图表实例');
      this.chartInstance.setOption(option);
    } else {
      console.log('[UserDetail] 初始化新图表（lazyLoad）');
      component.init((canvas, width, height, dpr) => {
        console.log('[UserDetail] canvas 初始化回调');
        const chart = echarts.init(canvas, null, {
          width: width, height: height, devicePixelRatio: dpr
        });
        chart.setOption(option);
        this.chartInstance = chart;
        console.log('[UserDetail] 图表初始化成功');
        return chart;
      }, option);
    }
  },

  // === 高颜值 ECharts 配置项 ===
  getChartOption(xData, yData, themeColor) {
    return {
      grid: { left: 10, right: 50, top: 15, bottom: 30, containLabel: false },
      tooltip: {
        trigger: 'axis',
        axisPointer: {
          type: 'cross',
          label: { backgroundColor: '#2b2b36', fontSize: 12 },
          lineStyle: { color: 'rgba(255,255,255,0.2)', type: 'dashed' }
        },
        backgroundColor: 'rgba(20,20,30,0.9)',
        borderColor: 'rgba(255,255,255,0.1)',
        textStyle: { color: '#fff', fontSize: 13 },
        formatter: function (params) {
          const val = params[0].value;
          const prefix = val >= 0 ? '+' : '';
          const color = val >= 0 ? '#10b981' : '#ef4444';
          return `${params[0].name}\n收益率：${prefix}${val}%`;
        }
      },
      xAxis: {
        type: 'category',
        data: xData,
        boundaryGap: false,
        axisLine: { show: false }, 
        axisTick: { show: false }, 
        axisLabel: {
          color: 'rgba(255, 255, 255, 0.4)',
          fontSize: 13,
          showMinLabel: true,
          showMaxLabel: true,
          interval: Math.max(1, Math.floor(xData.length / 4))
        }
      },
      yAxis: {
        type: 'value',
        position: 'right', 
        splitLine: {
          show: true,
          lineStyle: { color: 'rgba(255,255,255,0.05)', type: 'dashed' }
        },
        axisLabel: {
          color: 'rgba(255, 255, 255, 0.4)',
          fontSize: 13,
          formatter: '{value}%'
        }
      },
      series:[{
        data: yData,
        type: 'line',
        smooth: 0.25, 
        symbol: 'none', 
        lineStyle: { color: themeColor, width: 1.5 },
        areaStyle: {
          color: new echarts.graphic.LinearGradient(0, 0, 0, 1,[
            { offset: 0, color: hexToRgba(themeColor, 0.25) },
            { offset: 1, color: hexToRgba(themeColor, 0.02) }
          ])
        }
      }]
    };
  },

  async switchRange(e) {
    const r = e.currentTarget.dataset.r;
    this.setData({ activeRange: r, hoverPoint: null });
    
    // 重新生成图表（使用实时数据）
    const rt = getApp().globalData.realtimeData;
    if (rt && rt.success) {
      this._updateChart(rt);
    }
  },

  // 评论
  async loadComments() {
    try {
      const res = await app.request({ url: `/community/comments/${this.data.userId}` });
      this.setData({ comments: res.comments || [] });
    } catch (e) {}
  },

  async toggleFollow() {
    try {
      const res = await app.request({ url: `/user/follow/${this.data.userId}`, method: 'POST' });
      this.setData({ isFollowing: res.isFollowing });
      wx.showToast({ title: res.isFollowing ? '已关注' : '已取消关注', icon: 'success' });
    } catch (e) {}
  },

  onCommentInput(e) { this.setData({ myComment: e.detail.value }); },

  async postComment() {
    if (!this.data.myComment.trim()) return;
    if (!wx.getStorageSync('token')) { wx.navigateTo({ url: '/pages/register/register' }); return; }
    this.setData({ postLoading: true });
    try {
      const res = await app.request({
        url: '/community/comment', method: 'POST',
        data: { targetUserId: this.data.userId, content: this.data.myComment.trim() }
      });
      if (res.success) { this.setData({ myComment: '' }); this.loadComments(); wx.showToast({ title: '发送成功', icon: 'success' }); }
      else wx.showModal({ title: '发送失败', content: res.message || '内容违规', showCancel: false });
    } catch (e) {}
    finally { this.setData({ postLoading: false }); }
  },

  async likeComment(e) {
    await app.request({ url: `/community/like/${e.currentTarget.dataset.id}`, method: 'POST' });
    this.loadComments();
  },

  // 图片加载失败处理
  onImgErr(e) {
    const idx = e.currentTarget.dataset.idx;
    const holdings = this.data.contractHoldings;
    if (holdings[idx]) {
      holdings[idx].symbolLower = 'default';
      this.setData({ contractHoldings: holdings });
    }
  }
});
