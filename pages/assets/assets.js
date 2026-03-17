import * as echarts from '../../components/ec-canvas/echarts';

const app = getApp();

// 辅助函数：将 Hex 颜色转为带有透明度的 Rgba 颜色 (用于渐变)
function hexToRgba(hex, opacity) {
  let result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  return result ? `rgba(${parseInt(result[1], 16)}, ${parseInt(result[2], 16)}, ${parseInt(result[3], 16)}, ${opacity})` : null;
}

Page({
  data: {
    readonly: false, targetUserId: null, targetNickname: '',
    hasApiConfig: null,
    totalAssets: 0, profitAmount: 0, profitRate: 0,
    monthRate: 0, monthDays: 0, yearRate: 0, yearDays: 0, totalRate: 0,
    holdings: [], filteredHoldings: [], exchanges:[], activeEx: 'all',
    chartData:[], chartSummary: null, activeRange: '30d', chartLoading: false,
    snapshots:[], showSnap: false,
    hideAmount: false, loading: false,
    
    // ECharts 延迟加载配置
    ec: {
      lazyLoad: true 
    }
  },

  onLoad(o) {
    this.chartInstance = null; // 初始化绑定到当前 Page 对象上，更安全
    const readonly = o.readonly === 'true', userId = o.userId || null;
    this.setData({ readonly, targetUserId: userId });
    if (readonly && userId) {
      wx.setNavigationBarTitle({ title: '选手资产' });
      this.load(userId);
    } else {
      this.load(null);
    }
  },

  onShow() {
    if (!this.data.readonly) this.load(null);
  },

  onUnload() {
    // 页面销毁时清理图表内存
    if (this.chartInstance) {
      try {
        this.chartInstance.dispose();
      } catch (e) {
        console.warn('[Assets] 清理图表失败:', e.message);
      }
      this.chartInstance = null;
    }
  },

  onPullDownRefresh() {
    this.load(this.data.targetUserId).then(() => wx.stopPullDownRefresh());
  },

  async load(userId) {
    const token = wx.getStorageSync('token');
    if (!token && !userId) {
      this.setData({ hasApiConfig: false });
      return;
    }
    this.setData({ loading: true });
    try {
      if (!userId) {
        const rt = await getApp().getRealtimeData(true);
        if (rt && rt.message === '未配置 API') {
          this.setData({ hasApiConfig: false, loading: false });
          return;
        }
        if (rt && rt.success && parseFloat(rt.totalAssets || 0) > 0) {
          this.processAssets(rt);
          this._updateChart(rt);
          return;
        }
        this.setData({ hasApiConfig: false, loading: false });
        return;
      } else {
        const rt = await getApp().getRealtimeData();
        if (rt && rt.success) {
          this.processAssets(rt);
          this._updateChart(rt);
        }
      }
    } catch (e) {
      console.error('[Assets]', e);
      if (this.data.hasApiConfig === null && !this.data.totalAssets) {
        this.setData({ hasApiConfig: false });
      }
    } finally {
      this.setData({ loading: false });
    }
  },

  processAssets(r) {
    if (!r) {
      if (this.data.hasApiConfig === null) this.setData({ hasApiConfig: false });
      return;
    }
    if (r.hasApiConfig === false || (r.message === '未配置API' && !r.success)) {
      this.setData({ hasApiConfig: false });
      return;
    }
    if (r.success === false || r.error || r.message) {
      return;
    }
    
    const totalAssets = parseFloat(r.totalAssets || 0);
    if (totalAssets === 0 && this.data.totalAssets && parseFloat(this.data.totalAssets) > 0) {
      return;
    }

    const raw = r.holdings ||[];
    const filteredRaw = raw.filter(h => {
      if (h.symbol === 'USDT') return false;
      if (h.account === 'futures' && h.symbol === 'USDT' && (h.side === 'BALANCE' || h.side === 'NONE')) return false;
      return true;
    });
    
    const contractH = filteredRaw.filter(h => h.account === 'futures' || h.account === 'contract');
    const earnH     = filteredRaw.filter(h => h.account === 'earn');
    const spotH     = filteredRaw.filter(h => !h.account || h.account === 'spot');

    const mapHolding = h => ({
      ...h,
      symbolName: (h.symbol || 'default').replace('USDT', ''),
      symbolLower: (h.symbol || 'default').toLowerCase().replace('usdt', '') || 'default',
      pnlRate: parseFloat(h.roe || h.pnlRate || 0).toFixed(2),
      pnlAmt: parseFloat(h.unrealizedProfit || h.pnlAmt || h.pnlAmount || 0).toFixed(2),
      accountLabel: h.account === 'futures' ? '合约' : h.account === 'earn' ? '理财' : '现货',
      side: h.side || '',
      entryPrice: h.entryPrice || 0,
      markPrice: h.markPrice || 0,
      leverage: h.leverage || 1
    });

    const mapped = filteredRaw.map(mapHolding);
    const exchanges = [...new Set(raw.map(h => h.exchange))];
    const allSnapshots = r.snapshots ||[];
    
    const newData = {
      hasApiConfig: true,
      totalAssets:  parseFloat(r.totalAssets || 0).toFixed(2),
      profitAmount: parseFloat(r.profitAmount || 0).toFixed(2),
      profitRate:   parseFloat(r.profitRate   || 0).toFixed(2),
      monthRate:    parseFloat(r.monthRate    || 0).toFixed(2),
      monthDays:    r.monthDays || 0,
      yearRate:     parseFloat(r.yearRate     || 0).toFixed(2),
      yearDays:     r.yearDays  || 0,
      totalRate:    parseFloat(r.totalRate    || 0).toFixed(2),
      targetNickname: r.nickname || '',
      holdings: mapped,
      filteredHoldings: mapped,
      exchanges,
      snapshots: allSnapshots.slice(0, 60),
      allSnapshots: allSnapshots
    };
    
    this.setData(newData);
  },

  _convertSnapshotsToChartData(snapshots, range) {
    if (!snapshots || !snapshots.length) return[];
    const now = new Date();
    let days = 7;
    if (range === '30d') days = 30;
    else if (range === '90d') days = 90;
    else if (range === '1y') days = 365;
    
    const cutoff = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
    const filtered = snapshots
      .filter(s => new Date(s.date) >= cutoff)
      .sort((a, b) => new Date(a.date) - new Date(b.date));
    
    return filtered.map(s => ({
      date: s.date,
      label: s.date.slice(5),
      rate: s.cumRate || 0
    }));
  },

  _updateChart(rt) {
    const now = new Date();
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    
    const formatDate = (date) => {
      return (date.getMonth() + 1) + '.' + date.getDate();
    };
    
    const yesterdayStr = formatDate(yesterday);
    const todayStr = formatDate(now);
    const fullDateStr = now.getFullYear() + '-' + 
      String(now.getMonth() + 1).padStart(2, '0') + '-' + 
      String(now.getDate()).padStart(2, '0');
    
    const currentRate = parseFloat(rt.totalRate || 0);
    const chartData =[
      {
        date: fullDateStr, label: yesterdayStr,
        assets: parseFloat(rt.totalAssets || 0).toFixed(2), rate: 0 
      },
      {
        date: fullDateStr, label: todayStr,
        assets: parseFloat(rt.totalAssets || 0).toFixed(2), rate: currentRate
      }
    ];
    this.processChart(chartData, rt.totalRate);
  },

  // 整理数据，并触发 ECharts 渲染 (已加入安全延迟)
  processChart(data, totalRate) {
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
      this.initOrUpdateChart(data, rate);
    }, 400); 
  },

  // === ECharts 图表初始化核心 ===
  initOrUpdateChart(data, currentTotalRate) {
    const component = this.selectComponent('#mychart-dom-line');
    if (!component) {
      console.warn('[ECharts] 找不到图表容器');
      return;
    }

    const xData = data.map(item => item.label);
    const yData = data.map(item => {
      const val = parseFloat(item.rate);
      return isNaN(val) ? 0 : val;
    });
    
    const isUp = currentTotalRate >= 0;
    const themeColor = isUp ? '#10b981' : '#ef4444'; 

    const option = this.getChartOption(xData, yData, themeColor);

    if (this.chartInstance) {
      this.chartInstance.setOption(option);
    } else {
      component.init((canvas, width, height, dpr) => {
        const chart = echarts.init(canvas, null, {
          width: width, height: height, devicePixelRatio: dpr
        });
        chart.setOption(option);
        this.chartInstance = chart; // 保存实例
        return chart;
      });
    }
  },

  // === 高颜值 ECharts 配置项 ===
  getChartOption(xData, yData, themeColor) {
    return {
      grid: { left: 10, right: 40, top: 20, bottom: 20, containLabel: false },
      tooltip: {
        trigger: 'axis',
        axisPointer: {
          type: 'cross',
          label: { backgroundColor: '#2b2b36', fontSize: 10 },
          lineStyle: { color: 'rgba(255,255,255,0.2)', type: 'dashed' }
        },
        backgroundColor: 'rgba(20,20,30,0.9)',
        borderColor: 'rgba(255,255,255,0.1)',
        textStyle: { color: '#fff', fontSize: 12 },
        formatter: function (params) {
          const val = params[0].value;
          const prefix = val >= 0 ? '+' : '';
          const color = val >= 0 ? '#10b981' : '#ef4444';
          return `${params[0].name}\n收益率: <span style="color:${color};font-weight:bold">${prefix}${val}%</span>`;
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
          fontSize: 10,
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
          fontSize: 10,
          formatter: '{value}%'
        }
      },
      series:[{
        data: yData,
        type: 'line',
        smooth: 0.25, 
        symbol: 'none', 
        lineStyle: { color: themeColor, width: 2.5 },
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
    this.setData({ activeRange: r, chartLoading: true });
    try {
      const res = await app.request({ url: '/assets/chart', data: { range: r, userId: this.data.targetUserId || undefined } });
      this.processChart(res.data ||[], this.data.totalRate);
    } catch (e) { 
      const allSnapshots = this.data.allSnapshots ||[];
      const chartData = this._convertSnapshotsToChartData(allSnapshots, r);
      this.processChart(chartData, this.data.totalRate);
    }
    finally { this.setData({ chartLoading: false }); }
  },

  filterEx(e) {
    const ex = e.currentTarget.dataset.ex;
    const list = ex === 'all' ? this.data.holdings : this.data.holdings.filter(h => h.exchange === ex);
    this.setData({ activeEx: ex, filteredHoldings: list });
  },

  toggleHide()   { this.setData({ hideAmount: !this.data.hideAmount }); },
  toggleSnap()   { this.setData({ showSnap: !this.data.showSnap }); },
  goToApiConfig(){ wx.navigateTo({ url: '/pages/api-config/api-config' }); },
  onImgErr(e)    {
    const i = e.currentTarget.dataset.idx;
    const h =[...this.data.holdings];
    h[i] = { ...h[i], symbolLower: 'usdt' };
    this.setData({ holdings: h, filteredHoldings: h });
  }
});