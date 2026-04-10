const axios = require('axios');
const crypto = require('crypto');
const https = require('https');
const { HttpsProxyAgent } = require('https-proxy-agent');
const { ApifyClient } = require('apify-client');
const Trader = require('../models/Trader');
const User = require('../models/User');
const AssetSnapshot = require('../models/AssetSnapshot');
const { RankingRecord } = require('../models/index');
const dayjs = require('dayjs');
const fs = require('fs');
const path = require('path');

let lastSyncTime = 0;
let lastPositionSyncTime = 0;
const SYNC_INTERVAL = 5 * 60 * 1000;

const getProxyUrl = () => process.env.HTTPS_PROXY || process.env.HTTP_PROXY || '';
const getBinanceBase = () => process.env.WORKER_PROXY || 'https://api.binance.com';
const getBinanceFapiBase = () => process.env.WORKER_PROXY || 'https://fapi.binance.com';
const getBinanceApiKey = () => process.env.BINANCE_API_KEY || '';
const getBinanceApiSecret = () => process.env.BINANCE_API_SECRET || '';
const getApifyToken = () => process.env.APIFY_API_TOKEN || '';

function getProxyAgent() {
  const proxyUrl = getProxyUrl();
  if (!proxyUrl) return null;
  try {
    return new HttpsProxyAgent(proxyUrl, { timeout: 60000, keepAlive: true });
  } catch (e) {
    console.error('[Proxy] 创建代理失败:', e.message);
    return null;
  }
}

function generateSignature(queryString, secret) {
  return crypto
    .createHmac('sha256', secret)
    .update(queryString)
    .digest('hex');
}

const createAxios = () => {
  const proxyAgent = getProxyAgent();
  return axios.create({
    timeout: 30000,
    httpsAgent: proxyAgent || new https.Agent({ rejectUnauthorized: false, keepAlive: true }),
    proxy: false,
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      'Accept': 'application/json',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8'
    }
  });
};

const avatarDir = path.join(__dirname, '../public/avatars/traders');
if (!fs.existsSync(avatarDir)) {
  fs.mkdirSync(avatarDir, { recursive: true });
}

async function downloadAvatar(avatarUrl, traderId) {
  if (!avatarUrl) {
    return avatarUrl;
  }
  
  try {
    const url = new URL(avatarUrl);
    const ext = path.extname(url.pathname) || '.png';
    const filename = `${traderId}${ext}`;
    const localPath = path.join(avatarDir, filename);
    
    if (fs.existsSync(localPath)) {
      return `/avatars/traders/${filename}`;
    }
    
    const client = createAxios();
    const response = await client.get(avatarUrl, { 
      responseType: 'arraybuffer',
      timeout: 10000
    });
    
    fs.writeFileSync(localPath, response.data);
    console.log(`[Avatar] Downloaded: ${filename}`);
    return `/avatars/traders/${filename}`;
  } catch (e) {
    console.error(`[Avatar] Download failed for ${traderId}:`, e.message);
    return avatarUrl;
  }
}

class TraderCrawlerService {
  constructor() {
    this.initialized = false;
  }

  async init() {
    if (this.initialized) return;
    console.log('[TraderCrawler] 初始化交易员爬虫服务...');
    this.initialized = true;
  }

  async fetchBinanceLeaderboardViaApify(limit = 10, statisticsType = 'ROI') {
    const apifyToken = getApifyToken();
    
    if (!apifyToken) {
      console.log('[TraderCrawler] 未配置 APIFY_API_TOKEN，跳过 Apify 方式');
      return [];
    }
    
    try {
      console.log(`[TraderCrawler] 使用 Apify 获取币安排行榜 (${statisticsType})...`);
      
      const client = new ApifyClient({ token: apifyToken });
      
      const runInput = {
        isShared: true,
        isTrader: true,
        tradeType: 'PERPETUAL',
        periodType: 'ALL',
        statisticsType: statisticsType
      };
      
      const run = await client.actor('muhammetakkurtt/binance-leaderboard-scraper').call(runInput);
      
      const traders = [];
      let count = 0;
      
      for await (const item of client.dataset(run.defaultDatasetId).iterateItems()) {
        if (count >= limit) break;
        
        const traderId = `binance_${item.encryptedUid || item.nickName}`;
        let avatarUrl = item.userPhotoUrl || '';
        
        if (avatarUrl && !avatarUrl.includes('predefined')) {
          avatarUrl = await downloadAvatar(avatarUrl, item.encryptedUid || item.nickName);
        }
        
        traders.push({
          traderId: traderId,
          nickname: item.nickName || `Trader_${item.encryptedUid?.slice(0, 6)}`,
          avatar: avatarUrl,
          exchange: 'binance',
          roi: parseFloat(item.roi?.toFixed(2)) || 0,
          pnl: parseFloat(item.pnl?.toFixed(2)) || 0,
          totalTrades: 0,
          winRate: 0,
          totalFollowers: parseInt(item.followerCount) || 0,
          sourceType: 'apify',
          encryptedUid: item.encryptedUid,
          positionShared: item.positionShared
        });
        
        count++;
      }
      
      console.log(`[TraderCrawler] Apify 获取到 ${traders.length} 个币安交易员 (${statisticsType})`);
      return traders;
    } catch (e) {
      console.error('[TraderCrawler] Apify 获取失败:', e.message);
      return [];
    }
  }

  async fetchBinanceCopyTradeTraders(limit = 30) {
    const client = createAxios();
    const traders = [];

    try {
      console.log('[TraderCrawler] 使用币安跟单交易免费API获取交易员...');

      const response = await client.post(
        'https://www.binance.com/bapi/futures/v1/friendly/future/copy-trade/home-page/query-list',
        {
          pageNumber: 1,
          pageSize: Math.min(limit, 30),
          timeRange: '30D',
          dataType: 'PNL',
          favoriteOnly: false,
          hideFull: false,
          nickname: '',
          order: 'DESC',
          userAsset: 0,
          portfolioType: 'ALL',
          useAiRecommended: true
        },
        {
          headers: {
            'Content-Type': 'application/json',
            'Origin': 'https://www.binance.com',
            'Referer': 'https://www.binance.com/en/copy-trading'
          }
        }
      );

      if (response.data && response.data.code === '000000' && response.data.data && response.data.data.list) {
        const list = response.data.data.list;

        for (const item of list) {
          let avatarUrl = item.avatarUrl || '';

          if (avatarUrl && !avatarUrl.includes('predefined')) {
            const portfolioId = item.leadPortfolioId || '';
            avatarUrl = await downloadAvatar(avatarUrl, `ct_${portfolioId}`).catch(() => avatarUrl);
          }

          traders.push({
            traderId: `binance_ct_${item.leadPortfolioId || item.nickname}`,
            nickname: item.nickname || `Trader_${(item.leadPortfolioId || '').slice(0, 6)}`,
            avatar: avatarUrl,
            exchange: 'binance',
            roi: parseFloat(item.roi) || 0,
            pnl: parseFloat(item.pnl) || 0,
            totalTrades: 0,
            winRate: parseFloat(item.winRate) || 0,
            totalFollowers: parseInt(item.currentCopyCount) || 0,
            sourceType: 'copytrade_api',
            leadPortfolioId: item.leadPortfolioId,
            aum: parseFloat(item.aum) || 0,
            mdd: parseFloat(item.mdd) || 0,
            sharpRatio: parseFloat(item.sharpRatio) || 0,
            chartItems: item.chartItems || [],
            apiKeyTag: item.apiKeyTag || null
          });
        }

        console.log(`[TraderCrawler] 币安跟单API获取到 ${traders.length} 个交易员 (总计: ${response.data.data.total})`);
      }
    } catch (e) {
      console.error('[TraderCrawler] 币安跟单API获取失败:', e.message);
    }

    return traders;
  }

  async fetchBinanceCopyTradeDailyPicks() {
    const client = createAxios();
    const traders = [];

    try {
      console.log('[TraderCrawler] 获取币安跟单每日推荐...');

      const response = await client.get(
        'https://www.binance.com/bapi/futures/v1/friendly/future/copy-trade/home-page/daily-picks',
        {
          headers: {
            'Origin': 'https://www.binance.com',
            'Referer': 'https://www.binance.com/en/copy-trading'
          }
        }
      );

      if (response.data && response.data.code === '000000' && response.data.data && response.data.data.list) {
        const list = response.data.data.list;

        for (const item of list) {
          let avatarUrl = item.avatarUrl || '';

          if (avatarUrl && !avatarUrl.includes('predefined')) {
            const portfolioId = item.leadPortfolioId || '';
            avatarUrl = await downloadAvatar(avatarUrl, `ct_${portfolioId}`).catch(() => avatarUrl);
          }

          traders.push({
            traderId: `binance_ct_${item.leadPortfolioId || item.nickname}`,
            nickname: item.nickname || `Trader_${(item.leadPortfolioId || '').slice(0, 6)}`,
            avatar: avatarUrl,
            exchange: 'binance',
            roi: parseFloat(item.roi) || 0,
            pnl: parseFloat(item.pnl) || 0,
            totalTrades: 0,
            winRate: parseFloat(item.winRate) || 0,
            totalFollowers: parseInt(item.currentCopyCount) || 0,
            sourceType: 'copytrade_daily',
            leadPortfolioId: item.leadPortfolioId,
            aum: parseFloat(item.aum) || 0,
            mdd: parseFloat(item.mdd) || 0,
            chartItems: item.chartItems || []
          });
        }

        console.log(`[TraderCrawler] 每日推荐获取到 ${traders.length} 个交易员`);
      }
    } catch (e) {
      console.error('[TraderCrawler] 每日推荐获取失败:', e.message);
    }

    return traders;
  }

  async fetchBinanceCopyTradeHistory(portfolioId, pageSize = 10) {
    const client = createAxios();

    try {
      const response = await client.post(
        'https://www.binance.com/bapi/futures/v1/public/future/copy-trade/lead-portfolio/trade-history',
        {
          portfolioId: portfolioId,
          pageSize: pageSize
        },
        {
          headers: {
            'Content-Type': 'application/json',
            'Origin': 'https://www.binance.com',
            'Referer': 'https://www.binance.com/en/copy-trading'
          }
        }
      );

      if (response.data && response.data.code === '000000' && response.data.data) {
        return response.data.data.list || [];
      }
    } catch (e) {
      console.error(`[TraderCrawler] 获取交易历史失败 ${portfolioId}:`, e.message);
    }

    return [];
  }

  async fetchBinanceCopyTradeDetail(portfolioId) {
    const client = createAxios();

    try {
      const response = await client.get(
        'https://www.binance.com/bapi/futures/v1/friendly/future/copy-trade/lead-portfolio/detail',
        {
          params: { portfolioId },
          headers: {
            'Origin': 'https://www.binance.com',
            'Referer': 'https://www.binance.com/en/copy-trading'
          }
        }
      );

      if (response.data && response.data.code === '000000' && response.data.data) {
        return response.data.data;
      }
    } catch (e) {
      console.error(`[TraderCrawler] 获取交易员详情失败 ${portfolioId}:`, e.message);
    }

    return null;
  }

  async fetchBinanceTopTradersWithAPI(limit = 20) {
    const client = createAxios();
    const traders = [];
    const apiKey = getBinanceApiKey();
    const apiSecret = getBinanceApiSecret();
    
    if (!apiKey || !apiSecret) {
      console.log('[TraderCrawler] 未配置 Binance API Key，跳过认证 API');
      return traders;
    }
    
    try {
      console.log('[TraderCrawler] 使用 API Key 获取交易员数据...');
      
      const timestamp = Date.now();
      const queryString = `timestamp=${timestamp}`;
      const signature = generateSignature(queryString, apiSecret);
      
      const response = await client.post(`${getBinanceFapiBase()}/fapi/leaderboard/topParticipants`, {
        tradeType: 'PERPETUAL',
        statisticsType: 'ROI',
        periodType: 'ALL',
        isTrader: true,
        limit
      }, {
        headers: {
          'Content-Type': 'application/json',
          'X-MBX-APIKEY': apiKey
        }
      });
      
      if (response.data && response.data.data) {
        for (const item of response.data.data) {
          traders.push({
            traderId: `binance_${item.encryptedUid || item.nickName}`,
            nickname: item.nickName || `Trader_${item.encryptedUid?.slice(0, 6)}`,
            avatar: item.photoUrl || '',
            exchange: 'binance',
            roi: parseFloat(item.ROI) || 0,
            pnl: parseFloat(item.PnL) || 0,
            totalTrades: parseInt(item.totalTrades) || 0,
            winRate: parseFloat(item.winRate) || 0,
            totalFollowers: parseInt(item.followerCount) || 0,
            sourceType: 'api'
          });
        }
        console.log(`[TraderCrawler] 通过 API Key 获取到 ${traders.length} 个交易员`);
      }
    } catch (e) {
      console.error('[TraderCrawler] API Key 方式失败:', e.message);
      if (e.response?.data) {
        console.error('[TraderCrawler] 错误详情:', JSON.stringify(e.response.data).slice(0, 200));
      }
    }
    
    return traders;
  }

  async fetchBinanceTopTraders(limit = 20) {
    const client = createAxios();
    const traders = [];
    
    try {
      console.log('[TraderCrawler] 获取币安排行榜交易员...');
      
      const response = await client.post(`${getBinanceFapiBase()}/fapi/leaderboard/topParticipants`, {
        tradeType: 'PERPETUAL',
        statisticsType: 'ROI',
        periodType: 'ALL',
        isTrader: true,
        limit: limit
      }, {
        headers: {
          'Content-Type': 'application/json'
        }
      });
      
      if (response.data && response.data.data) {
        for (const item of response.data.data) {
          traders.push({
            traderId: `binance_${item.encryptedUid || item.nickName}`,
            nickname: item.nickName || `Trader_${item.encryptedUid?.slice(0, 6)}`,
            avatar: item.photoUrl || '',
            exchange: 'binance',
            roi: parseFloat(item.ROI) || 0,
            pnl: parseFloat(item.PnL) || 0,
            totalTrades: parseInt(item.totalTrades) || 0,
            winRate: parseFloat(item.winRate) || 0,
            totalFollowers: parseInt(item.followerCount) || 0,
            sourceType: 'crawler'
          });
        }
      }
      
      console.log(`[TraderCrawler] 获取到 ${traders.length} 个币安交易员`);
    } catch (e) {
      console.error('[TraderCrawler] 获取币安交易员失败:', e.message);
      
      if (e.response?.status === 404 || e.response?.status === 400) {
        console.log('[TraderCrawler] 尝试使用备用API...');
        return await this.fetchBinanceTopTradersBackup(limit);
      }
    }
    
    return traders;
  }

  async fetchBinanceTopTradersBackup(limit = 20) {
    const client = createAxios();
    const traders = [];
    
    try {
      console.log('[TraderCrawler] 尝试从 GitHub 数据源获取...');
      
      const response = await client.get('https://raw.githubusercontent.com/bukowa/binance-leaderboard/main/binance/traders.json', {
        timeout: 15000
      });
      
      if (response.data && Array.isArray(response.data)) {
        const sortedTraders = response.data
          .filter(t => t.tradeType === 'PERPETUAL' && t.positionShared)
          .sort((a, b) => (b.roi || 0) - (a.roi || 0))
          .slice(0, limit);
        
        for (const item of sortedTraders) {
          traders.push({
            traderId: `binance_${item.encryptedUid}`,
            nickname: item.nickName || `Trader_${item.encryptedUid?.slice(0, 6)}`,
            avatar: item.userPhotoUrl || '',
            exchange: 'binance',
            roi: parseFloat((item.roi * 100).toFixed(2)) || 0,
            pnl: parseFloat(item.pnl?.toFixed(2)) || 0,
            totalTrades: 0,
            winRate: 0,
            totalFollowers: parseInt(item.followerCount) || 0,
            sourceType: 'github'
          });
        }
        
        console.log(`[TraderCrawler] 从 GitHub 获取到 ${traders.length} 个交易员`);
      }
    } catch (e) {
      console.error('[TraderCrawler] GitHub 数据源也失败:', e.message);
    }
    
    return traders;
  }

  async fetchOKXTopTraders(limit = 20) {
    const client = createAxios();
    const traders = [];
    
    try {
      console.log('[TraderCrawler] 获取 OKX 交易员排行榜...');
      
      const response = await client.get('https://www.okx.com/api/v5/copytrading/public-lead-traders', {
        params: {
          instType: 'SWAP',
          limit: limit
        }
      });
      
      if (response.data && response.data.code === '0' && response.data.data && response.data.data[0]?.ranks) {
        const leadTraders = response.data.data[0].ranks;
        
        for (const item of leadTraders) {
          const traderId = `okx_${item.uniqueCode || item.nickName}`;
          let avatarUrl = item.portLink || '';
          
          if (avatarUrl) {
            avatarUrl = await downloadAvatar(avatarUrl, item.uniqueCode || item.nickName);
          }
          
          traders.push({
            traderId: traderId,
            nickname: item.nickName || `OKX_Trader_${item.uniqueCode?.slice(0, 6)}`,
            avatar: avatarUrl,
            exchange: 'okx',
            roi: parseFloat((parseFloat(item.pnlRatio) * 100).toFixed(2)) || 0,
            pnl: parseFloat(item.pnl) || 0,
            totalTrades: 0,
            winRate: parseFloat((parseFloat(item.winRatio || 0) * 100).toFixed(2)) || 0,
            totalFollowers: parseInt(item.accCopyTraderNum) || 0,
            sourceType: 'api',
            pnlRatios: item.pnlRatios || []
          });
        }
        
        console.log(`[TraderCrawler] 从 OKX 获取到 ${traders.length} 个交易员`);
      } else {
        console.log('[TraderCrawler] OKX API 返回数据格式异常:', JSON.stringify(response.data).slice(0, 200));
      }
    } catch (e) {
      console.error('[TraderCrawler] 获取 OKX 交易员失败:', e.message);
    }
    
    return traders;
  }

  async fetchOKXTraderPositions(uniqueCode) {
    const client = createAxios();
    
    try {
      const response = await client.get('https://www.okx.com/api/v5/copytrading/public-current-subpositions', {
        params: {
          instType: 'SWAP',
          uniqueCode: uniqueCode
        }
      });
      
      if (response.data && response.data.code === '0' && response.data.data) {
        return response.data.data
          .filter(pos => pos.instId && pos.openAvgPx && pos.subPos)
          .map(pos => ({
            symbol: pos.instId,
            side: pos.posSide === 'long' ? 'LONG' : 'SHORT',
            entryPrice: parseFloat(pos.openAvgPx) || 0,
            markPrice: parseFloat(pos.markPx) || 0,
            amount: Math.abs(parseFloat(pos.subPos)) || 0,
            leverage: parseFloat(pos.lever) || 1,
            unrealizedProfit: parseFloat(pos.upl) || 0,
            roe: parseFloat(pos.uplRatio) * 100 || 0
          }));
      }
    } catch (e) {
      console.error(`[TraderCrawler] 获取 OKX 持仓失败 ${uniqueCode}:`, e.message);
    }
    
    return [];
  }

  async fetchBinanceTraderPositions(encryptedUid) {
    const client = createAxios();
    
    try {
      const response = await client.post(`${getBinanceFapiBase()}/fapi/leaderboard/otherPosition`, {
        encryptedUid: encryptedUid,
        tradeType: 'PERPETUAL'
      }, {
        headers: {
          'Content-Type': 'application/json'
        }
      });
      
      if (response.data && response.data.data) {
        return response.data.data.map(pos => ({
          symbol: pos.symbol,
          side: parseFloat(pos.positionAmt) > 0 ? 'LONG' : 'SHORT',
          entryPrice: parseFloat(pos.entryPrice),
          markPrice: parseFloat(pos.markPrice),
          amount: Math.abs(parseFloat(pos.positionAmt)),
          leverage: parseFloat(pos.leverage) || 1,
          unrealizedProfit: parseFloat(pos.unRealizedProfit) || 0,
          roe: parseFloat(pos.roe) || 0
        }));
      }
    } catch (e) {
      console.error(`[TraderCrawler] 获取持仓失败 ${encryptedUid}:`, e.message);
    }
    
    return [];
  }

  async syncTradersToDatabase(traders) {
    const results = {
      added: 0,
      updated: 0,
      failed: 0
    };
    
    for (const traderData of traders) {
      try {
        let marginBalance = 0;
        let aum = traderData.aum || 0;
        
        if (traderData.leadPortfolioId) {
          const detail = await this.fetchBinanceCopyTradeDetail(traderData.leadPortfolioId);
          if (detail) {
            marginBalance = parseFloat(detail.marginBalance) || 0;
            aum = parseFloat(detail.aumAmount) || aum;
          }
          await new Promise(r => setTimeout(r, 300));
        }
        
        let trader = await Trader.findOne({ traderId: traderData.traderId });
        
        if (!trader) {
          trader = await Trader.create({
            ...traderData,
            aum,
            marginBalance,
            initialAssets: marginBalance || aum || 10000,
            totalAssets: marginBalance || aum || 10000,
            historyRoi: traderData.roi || 0,
            status: 'active'
          });
          
          const virtualUser = await this.createVirtualUser(trader);
          await Trader.updateOne(
            { traderId: traderData.traderId },
            { virtualUserId: virtualUser.openid }
          );
          
          results.added++;
          console.log(`[TraderCrawler] 新增交易员: ${traderData.nickname}`);
        } else {
          await Trader.updateOne(
            { traderId: traderData.traderId },
            {
              $set: {
                nickname: traderData.nickname,
                avatar: traderData.avatar,
                roi: traderData.roi,
                pnl: traderData.pnl,
                aum,
                marginBalance,
                totalTrades: traderData.totalTrades,
                winRate: traderData.winRate,
                totalFollowers: traderData.totalFollowers,
                pnlRatios: traderData.pnlRatios || [],
                lastSyncAt: new Date(),
                status: 'active'
              }
            }
          );
          results.updated++;
        }
      } catch (e) {
        console.error(`[TraderCrawler] 同步失败 ${traderData.traderId}:`, e.message);
        results.failed++;
      }
    }
    
    return results;
  }

  async createVirtualUser(trader) {
    const openid = `trader_${trader.traderId}`;
    
    let user = await User.findOne({ openid });
    
    if (!user) {
      user = await User.create({
        openid,
        nickname: trader.nickname,
        avatar: trader.avatar || '',
        uid: `TRADER_${trader.traderId.replace('binance_', 'BN').replace('okx_', 'OK').toUpperCase().slice(0, 15)}`,
        exchange: trader.exchange,
        status: 'approved',
        approvedAt: new Date()
      });
      console.log(`[TraderCrawler] 创建虚拟用户: ${trader.nickname}`);
    } else {
      user = await User.findOneAndUpdate(
        { openid },
        { 
          $set: { 
            nickname: trader.nickname,
            avatar: trader.avatar || '',
            exchange: trader.exchange
          } 
        },
        { new: true }
      );
    }
    
    const initialAssets = trader.marginBalance || trader.aum || trader.totalAssets || 10000;
    
    await AssetSnapshot.findOneAndUpdate(
      { userId: openid, date: 'INITIAL' },
      {
        userId: openid,
        date: 'INITIAL',
        totalAssets: initialAssets,
        holdings: [],
        netDeposit: 0,
        shares: initialAssets,
        nav: 1,
        dailyRate: 0,
        cumRate: 0
      },
      { upsert: true }
    );
    
    return user;
  }

  aggregatePositionsFromHistory(trades, markPrices = {}) {
    const posMap = {};

    for (const t of trades) {
      const sym = t.symbol || '';
      const posSide = t.positionSide || '';
      const key = `${sym}_${posSide}`;

      if (!posMap[key]) {
        posMap[key] = {
          symbol: sym,
          positionSide: posSide,
          netQty: 0,
          totalCost: 0,
          totalProfit: 0,
          tradeCount: 0,
          maxLeverage: 1
        };
      }

      const p = posMap[key];
      const qty = parseFloat(t.qty) || 0;
      const price = parseFloat(t.price) || 0;
      const profit = parseFloat(t.realizedProfit) || 0;

      if (t.side === 'BUY') {
        p.netQty += qty;
        p.totalCost += qty * price;
      } else {
        p.netQty -= qty;
        p.totalCost -= qty * price;
      }
      p.totalProfit += profit;
      p.tradeCount++;
      
      if (profit !== 0 && qty > 0 && price > 0) {
        const priceChangePct = Math.abs(profit) / (qty * price);
        const impliedLeverage = Math.round(priceChangePct > 0 ? 1 / priceChangePct : 1);
        if (impliedLeverage > p.maxLeverage && impliedLeverage >= 2 && impliedLeverage <= 125) {
          p.maxLeverage = impliedLeverage;
        }
      }
    }

    const positions = [];
    const leverages = [];
    for (const p of Object.values(posMap)) {
      if (Math.abs(p.netQty) < 0.0001) continue;
      if (p.maxLeverage > 1) leverages.push(p.maxLeverage);
    }
    const medianLeverage = leverages.length > 0 
      ? leverages.sort((a, b) => a - b)[Math.floor(leverages.length / 2)] 
      : 20;
    
    for (const p of Object.values(posMap)) {
      if (Math.abs(p.netQty) < 0.0001) continue;

      const side = p.netQty > 0 ? 'LONG' : 'SHORT';
      const absQty = Math.abs(p.netQty);
      const avgPrice = Math.abs(p.totalCost / p.netQty);
      const mp = markPrices[p.symbol] || avgPrice;
      const leverage = p.maxLeverage > 1 ? p.maxLeverage : medianLeverage;
      
      let unrealizedProfit = 0;
      if (mp !== avgPrice) {
        unrealizedProfit = side === 'LONG' 
          ? (mp - avgPrice) * absQty 
          : (avgPrice - mp) * absQty;
      }
      
      let roe = 0;
      if (avgPrice > 0) {
        const margin = avgPrice * absQty / leverage;
        if (margin > 0) {
          roe = (unrealizedProfit / margin) * 100;
        }
      }

      positions.push({
        symbol: p.symbol,
        side,
        entryPrice: parseFloat(avgPrice.toFixed(4)),
        markPrice: parseFloat(mp.toFixed(4)),
        amount: parseFloat(absQty.toFixed(6)),
        leverage,
        unrealizedProfit: parseFloat(unrealizedProfit.toFixed(4)),
        roe: parseFloat(roe.toFixed(2))
      });
    }

    return positions;
  }

  async fetchMarkPrices() {
    const client = createAxios();
    const prices = {};
    try {
      const res = await client.get('https://fapi.binance.com/fapi/v1/premiumIndex', { timeout: 10000 });
      if (Array.isArray(res.data)) {
        for (const item of res.data) {
          prices[item.symbol] = parseFloat(item.markPrice) || 0;
        }
      }
    } catch (e) {
      console.error('[TraderCrawler] 获取标记价格失败:', e.message);
    }
    return prices;
  }

  async syncAllTraderPositions() {
    const now = Date.now();
    if (now - lastPositionSyncTime < SYNC_INTERVAL) {
      console.log('[TraderCrawler] 持仓同步间隔未到，跳过');
      return { synced: 0, skipped: true };
    }
    lastPositionSyncTime = now;
    
    const traders = await Trader.find({ 
      status: 'active',
      syncEnabled: true,
      sourceType: { $in: ['crawler', 'api', 'github', 'copytrade_api', 'copytrade_daily'] }
    });
    
    const results = {
      synced: 0,
      failed: 0
    };
    
    for (const trader of traders) {
      try {
        let positions = [];
        let marginBalance = 0;
        let aum = trader.aum || 0;
        
        if (trader.exchange === 'binance' && trader.leadPortfolioId) {
          const detail = await this.fetchBinanceCopyTradeDetail(trader.leadPortfolioId);
          if (detail) {
            marginBalance = parseFloat(detail.marginBalance) || 0;
            aum = parseFloat(detail.aumAmount) || aum;
          }
          const history = await this.fetchBinanceCopyTradeHistory(trader.leadPortfolioId, 10);
          if (history.length > 0) {
            const markPrices = await this.fetchMarkPrices();
            positions = this.aggregatePositionsFromHistory(history, markPrices);
          }
        } else if (trader.exchange === 'binance') {
          const uid = trader.traderId.replace('binance_', '');
          positions = await this.fetchBinanceTraderPositions(uid);
        } else if (trader.exchange === 'okx') {
          const uniqueCode = trader.traderId.replace('okx_', '');
          positions = await this.fetchOKXTraderPositions(uniqueCode);
        }
        
        const TraderSyncService = require('./traderSyncService');
        await TraderSyncService.updateTraderPositions(trader.traderId, positions, {
          roi: trader.roi,
          winRate: trader.winRate,
          totalTrades: trader.totalTrades,
          pnl: trader.pnl,
          aum: aum,
          marginBalance: marginBalance
        });
        
        results.synced++;
        console.log(`[TraderCrawler] 同步持仓: ${trader.nickname}, 持仓数=${positions.length}`);
        
        await new Promise(r => setTimeout(r, 500));
      } catch (e) {
        console.error(`[TraderCrawler] 同步持仓失败 ${trader.nickname}:`, e.message);
        results.failed++;
        
        try {
          const updatedTrader = await Trader.findOne({ traderId: trader.traderId });
          if (updatedTrader && updatedTrader.virtualUserId) {
            await this.updateRankingRecord(updatedTrader);
          }
        } catch (updateError) {
          console.error(`[TraderCrawler] 更新排行榜记录失败 ${trader.nickname}:`, updateError.message);
        }
      }
    }
    
    return results;
  }

  async syncToVirtualUser(trader) {
    if (typeof trader === 'string') {
      trader = await Trader.findOne({ traderId: trader });
    }
    if (!trader) return;
    
    if (!trader.virtualUserId) {
      const virtualUser = await this.createVirtualUser(trader);
      trader.virtualUserId = virtualUser.openid;
      await Trader.updateOne({ traderId: trader.traderId }, { virtualUserId: virtualUser.openid });
      console.log(`[TraderCrawler] 为 ${trader.nickname} 创建虚拟用户: ${virtualUser.openid}`);
    }
    
    const openid = trader.virtualUserId;
    const today = dayjs().format('YYYY-MM-DD');
    
    const holdings = trader.positions.map(pos => ({
      symbol: pos.symbol.replace('USDT', ''),
      side: pos.side,
      entryPrice: pos.entryPrice,
      markPrice: pos.markPrice,
      price: pos.markPrice,
      amount: pos.amount,
      leverage: pos.leverage,
      margin: pos.amount * pos.entryPrice / pos.leverage,
      unrealizedProfit: pos.unrealizedProfit,
      roe: pos.roe || (pos.entryPrice > 0 && pos.leverage > 0 ? ((pos.markPrice - pos.entryPrice) / pos.entryPrice * 100 * (pos.side === 'SHORT' ? -1 : 1) * pos.leverage) : 0),
      liquidationPrice: 0,
      account: 'futures'
    }));
    
    const unrealizedProfit = trader.positions.reduce((sum, p) => sum + (p.unrealizedProfit || 0), 0);
    
    let initialSnap = await AssetSnapshot.findOne({ userId: openid, date: 'INITIAL' }).lean();
    if (!initialSnap) {
      const initialAssets = trader.marginBalance || trader.totalAssets || trader.initialAssets || 10000;
      await AssetSnapshot.findOneAndUpdate(
        { userId: openid, date: 'INITIAL' },
        {
          userId: openid,
          date: 'INITIAL',
          totalAssets: initialAssets,
          holdings: [],
          netDeposit: 0,
          shares: initialAssets,
          nav: 1,
          dailyRate: 0,
          cumRate: 0
        },
        { upsert: true }
      );
      initialSnap = await AssetSnapshot.findOne({ userId: openid, date: 'INITIAL' }).lean();
      console.log(`[TraderCrawler] ${trader.nickname} 重建INITIAL快照: ${initialAssets.toFixed(2)}`);
    }
    const initialAssets = initialSnap.totalAssets;
    
    const cumRate = initialAssets > 0 ? ((trader.totalAssets - initialAssets) / initialAssets) * 100 : 0;
    
    let todaySnap = await AssetSnapshot.findOne({ userId: openid, date: today }).lean();
    const prevSnap = todaySnap || await AssetSnapshot.findOne({ 
      userId: openid, 
      date: { $ne: 'INITIAL' } 
    }).sort({ date: -1 }).lean();
    
    const prevCumRate = prevSnap ? (prevSnap.cumRate || 0) : 0;
    const dailyRate = cumRate - prevCumRate;
    
    const d = dayjs(today);
    const monthStart = d.startOf('month').format('YYYY-MM-DD');
    const yearStart = d.startOf('year').format('YYYY-MM-DD');
    
    const monthStartSnap = await AssetSnapshot.findOne({ userId: openid, date: monthStart }).lean();
    let monthRate;
    if (monthStartSnap && monthStartSnap.totalAssets > 0) {
      monthRate = ((trader.totalAssets - monthStartSnap.totalAssets) / monthStartSnap.totalAssets) * 100;
    } else {
      monthRate = cumRate;
    }
    
    const yearStartSnap = await AssetSnapshot.findOne({ userId: openid, date: yearStart }).lean();
    let yearRate;
    if (yearStartSnap && yearStartSnap.totalAssets > 0) {
      yearRate = ((trader.totalAssets - yearStartSnap.totalAssets) / yearStartSnap.totalAssets) * 100;
    } else {
      yearRate = cumRate;
    }
    
    const shares = initialAssets;
    const nav = initialAssets > 0 ? trader.totalAssets / initialAssets : 1;
    
    await AssetSnapshot.findOneAndUpdate(
      { userId: openid, date: today },
      {
        userId: openid,
        date: today,
        totalAssets: trader.totalAssets,
        holdings,
        netDeposit: 0,
        unrealizedProfit,
        totalCost: trader.totalAssets,
        shares,
        nav,
        dailyRate,
        cumRate,
        monthRate,
        yearRate,
        realizedPnl: unrealizedProfit,
        updatedAt: new Date()
      },
      { upsert: true }
    );
    
    await this.updateRankingRecord(trader);
    
    console.log(`[TraderCrawler] 同步虚拟用户数据: ${trader.nickname}, 累计收益率=${cumRate.toFixed(2)}%, 月收益率=${monthRate.toFixed(2)}%, 年收益率=${yearRate.toFixed(2)}%, 初始资产=${initialAssets.toFixed(2)}, 当前资产=${trader.totalAssets.toFixed(2)}`);
  }

  async updateRankingRecord(trader) {
    const openid = trader.virtualUserId;
    if (!openid) return;
    
    const user = await User.findOne({ openid });
    if (!user) return;
    
    const today = dayjs().format('YYYY-MM-DD');
    const d = dayjs(today);
    const monthStart = d.startOf('month').format('YYYY-MM-DD');
    const yearStart = d.startOf('year').format('YYYY-MM-DD');
    
    let initialSnap = await AssetSnapshot.findOne({ userId: openid, date: 'INITIAL' }).lean();
    const initialAssets = initialSnap?.totalAssets || trader.initialAssets || trader.totalAssets;
    const profitAmount = trader.totalAssets - initialAssets;
    
    const totalRate = initialAssets > 0 ? ((trader.totalAssets - initialAssets) / initialAssets) * 100 : 0;
    
    const monthStartSnap = await AssetSnapshot.findOne({ userId: openid, date: monthStart }).lean();
    let monthRate;
    let monthBase = initialAssets;
    if (monthStartSnap && monthStartSnap.totalAssets > 0) {
      monthRate = ((trader.totalAssets - monthStartSnap.totalAssets) / monthStartSnap.totalAssets) * 100;
      monthBase = monthStartSnap.totalAssets;
    } else {
      monthRate = totalRate;
    }
    
    const yearStartSnap = await AssetSnapshot.findOne({ userId: openid, date: yearStart }).lean();
    let yearRate;
    let yearBase = initialAssets;
    if (yearStartSnap && yearStartSnap.totalAssets > 0) {
      yearRate = ((trader.totalAssets - yearStartSnap.totalAssets) / yearStartSnap.totalAssets) * 100;
      yearBase = yearStartSnap.totalAssets;
    } else {
      yearRate = totalRate;
    }
    
    const [monthDays, yearDays, totalDays] = await Promise.all([
      AssetSnapshot.distinct('date', { userId: openid, date: { $gte: monthStart, $lte: today, $ne: 'INITIAL' } }),
      AssetSnapshot.distinct('date', { userId: openid, date: { $gte: yearStart, $lte: today, $ne: 'INITIAL' } }),
      AssetSnapshot.distinct('date', { userId: openid, date: { $ne: 'INITIAL' } })
    ]);
    
    const hasFutures = trader.positions.length > 0;
    
    await RankingRecord.findOneAndUpdate(
      { userId: openid },
      {
        userId: openid,
        nickname: trader.nickname,
        avatar: trader.avatar || '',
        exchange: trader.exchange,
        hasFutures,
        monthRate,
        monthDays: monthDays.length,
        monthBaseAssets: monthBase,
        yearRate,
        yearDays: yearDays.length,
        yearBaseAssets: yearBase,
        totalRate,
        totalDays: totalDays.length,
        totalBaseAssets: initialAssets,
        totalAssets: trader.totalAssets,
        profitAmount: +profitAmount.toFixed(2),
        updatedAt: new Date()
      },
      { upsert: true }
    );
  }

  generateMockTraders(limit = 20) {
    const mockNames = [
      'CryptoKing', 'DiamondHands', 'MoonTrader', 'BullRunner', 'WhaleHunter',
      'SatoshiDisciple', 'DeFiMaster', 'AltcoinAce', 'FutureTrader', 'LeverageKing',
      'TrendFollower', 'BreakoutHunter', 'ScalpMaster', 'SwingTrader', 'PositionBuilder',
      'RiskManager', 'ProfitTaker', 'StopLossKing', 'MarginTrader', 'HODLer',
      'DCAPro', 'YieldFarmer', 'Arbitrageur', 'MarketMaker', 'Liquidator'
    ];
    
    const traders = [];
    for (let i = 0; i < limit; i++) {
      const roi = Math.random() * 500 + 50;
      const pnl = Math.random() * 100000 + 10000;
      const winRate = Math.random() * 30 + 50;
      const followers = Math.floor(Math.random() * 5000) + 100;
      
      traders.push({
        traderId: `binance_mock_${i + 1}`,
        nickname: mockNames[i % mockNames.length] + (i >= mockNames.length ? (i + 1) : ''),
        avatar: `https://api.dicebear.com/7.x/avataaars/svg?seed=${mockNames[i % mockNames.length]}`,
        exchange: 'binance',
        roi: parseFloat(roi.toFixed(2)),
        pnl: parseFloat(pnl.toFixed(2)),
        totalTrades: Math.floor(Math.random() * 500) + 50,
        winRate: parseFloat(winRate.toFixed(2)),
        totalFollowers: followers,
        sourceType: 'mock'
      });
    }
    
    console.log(`[TraderCrawler] 生成 ${traders.length} 个模拟交易员数据`);
    return traders;
  }

  generateMockPositions(trader) {
    const symbols = ['BTCUSDT', 'ETHUSDT', 'BNBUSDT', 'SOLUSDT', 'XRPUSDT', 'DOGEUSDT', 'ADAUSDT', 'AVAXUSDT'];
    const positions = [];
    const numPositions = Math.floor(Math.random() * 3) + 1;
    
    for (let i = 0; i < numPositions; i++) {
      const symbol = symbols[Math.floor(Math.random() * symbols.length)];
      const side = Math.random() > 0.5 ? 'LONG' : 'SHORT';
      const leverage = Math.floor(Math.random() * 10) + 1;
      const entryPrice = Math.random() * 50000 + 1000;
      const amount = Math.random() * 2 + 0.1;
      const profitPercent = (Math.random() - 0.4) * 20;
      
      positions.push({
        symbol,
        side,
        entryPrice: parseFloat(entryPrice.toFixed(2)),
        markPrice: parseFloat((entryPrice * (1 + profitPercent / 100)).toFixed(2)),
        amount: parseFloat(amount.toFixed(4)),
        leverage,
        unrealizedProfit: parseFloat((entryPrice * amount * profitPercent / 100).toFixed(2)),
        roe: parseFloat(profitPercent.toFixed(2))
      });
    }
    
    return positions;
  }

  async runFullSync(limit = 20, force = false) {
    const now = Date.now();
    if (!force && now - lastSyncTime < SYNC_INTERVAL) {
      console.log('[TraderCrawler] 距离上次同步不足5分钟，跳过');
      return { success: true, message: '同步间隔未到，跳过', skipped: true };
    }
    
    console.log('[TraderCrawler] 开始完整同步...');
    lastSyncTime = now;
    
    let traders = [];
    let source = 'unknown';
    
    console.log('[TraderCrawler] 优先使用币安跟单交易免费API...');
    const copyTradeTraders = await this.fetchBinanceCopyTradeTraders(limit);
    const dailyPicks = await this.fetchBinanceCopyTradeDailyPicks();
    
    const traderMap = new Map();
    for (const t of copyTradeTraders) {
      traderMap.set(t.traderId, t);
    }
    for (const t of dailyPicks) {
      if (!traderMap.has(t.traderId)) {
        traderMap.set(t.traderId, t);
      }
    }
    traders = Array.from(traderMap.values());
    source = 'copytrade_api';
    console.log(`[TraderCrawler] 币安跟单API合并后共 ${traders.length} 个交易员`);
    
    const apifyToken = getApifyToken();
    if (traders.length === 0 && apifyToken) {
      console.log('[TraderCrawler] 免费API失败，尝试 Apify...');
      
      const roiTraders = await this.fetchBinanceLeaderboardViaApify(limit, 'ROI');
      const pnlTraders = await this.fetchBinanceLeaderboardViaApify(limit, 'PNL');
      
      const apifyMap = new Map();
      for (const t of roiTraders) {
        apifyMap.set(t.traderId, t);
      }
      for (const t of pnlTraders) {
        if (!apifyMap.has(t.traderId)) {
          apifyMap.set(t.traderId, t);
        }
      }
      
      traders = Array.from(apifyMap.values());
      source = 'apify';
      
      console.log(`[TraderCrawler] Apify 合并后共 ${traders.length} 个交易员`);
    }
    
    if (traders.length === 0) {
      traders = await this.fetchOKXTopTraders(limit);
      source = 'okx';
    }
    
    if (traders.length === 0) {
      console.log('[TraderCrawler] OKX API 失败，尝试 Binance API Key...');
      traders = await this.fetchBinanceTopTradersWithAPI(limit);
      source = 'binance_api';
    }
    
    if (traders.length === 0) {
      console.log('[TraderCrawler] API Key 方式失败，尝试公开 API...');
      traders = await this.fetchBinanceTopTraders(limit);
      source = 'binance_public';
    }
    
    if (traders.length === 0) {
      console.log('[TraderCrawler] 公开 API 失败，尝试备用数据源...');
      traders = await this.fetchBinanceTopTradersBackup(limit);
      source = 'github';
    }
    
    if (traders.length === 0) {
      console.log('[TraderCrawler] 所有数据源都失败');
      return { success: false, message: '无法获取交易员数据', traders: 0 };
    }
    
    const syncResults = await this.syncTradersToDatabase(traders);
    
    console.log('[TraderCrawler] 同步持仓数据...');
    const positionResults = await this.syncAllTraderPositions();
    
    console.log(`[TraderCrawler] 同步完成: 新增=${syncResults.added}, 更新=${syncResults.updated}, 持仓同步=${positionResults.synced}`);
    
    return {
      success: true,
      traders: traders.length,
      added: syncResults.added,
      updated: syncResults.updated,
      positionsSynced: positionResults.synced,
      source
    };
  }
}

module.exports = new TraderCrawlerService();
