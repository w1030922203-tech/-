const express = require('express');
const router  = express.Router();
const auth    = require('../middleware/auth');
const jwt     = require('jsonwebtoken');
const RankingService = require('../services/rankingService');
const { RankingRecord, ApiConfig, AssetSnapshot } = require('../models/index');
const CryptoUtil = require('../utils/crypto');
const ExchangeService = require('../services/exchangeService');
const VirtualUserService = require('../services/virtualUserService');
const traderCrawler = require('../services/traderCrawlerService');

// 内存缓存：存储用户最近的数据（5分钟过期）
const dataCache = new Map();
const CACHE_TTL = 5 * 60 * 1000;

function getCachedData(userId) {
  const cached = dataCache.get(userId);
  if (cached && (Date.now() - cached.time) < CACHE_TTL) {
    return cached.data;
  }
  return null;
}

function setCachedData(userId, data) {
  dataCache.set(userId, { data, time: Date.now() });
}

// GET /api/ranking/top3  — 直接从数据库读取实时数据（由 /assets/realtime 更新）
router.get('/top3', async (req, res) => {
  try {
    const result = await RankingService.getTop3();
    res.json(result);
  } catch(e) { res.status(500).json({error:e.message}); }
});

// GET /api/ranking/list  — 获取所有用户的实时数据（与 /api/assets/realtime 使用相同的计算逻辑）
router.get('/list', async (req, res) => {
  try {
    traderCrawler.runFullSync(10).catch(e => console.error('[Ranking] 同步交易员失败:', e.message));
    
    const { period='month', page=1, limit=20 } = req.query;
    let myUserId = null;
    try { const t=(req.headers.authorization||'').replace('Bearer ',''); if(t) myUserId=jwt.verify(t,process.env.JWT_SECRET).openid; } catch(e){}
    
    const result = await RankingService.getRankingList(period, parseInt(page), parseInt(limit), myUserId);
    res.json(result);
  } catch(e) { res.status(500).json({error:e.message}); }
});

// GET /api/ranking/realtime-list  — 获取所有用户的实时数据（从数据库读取）
router.get('/realtime-list', async (req, res) => {
  try {
    const { period='month' } = req.query;
    const rateField = `${period}Rate`;
    const daysField = `${period}Days`;
    const minDays = period==='month'?25:period==='year'?250:0;
    
    // 获取当前登录用户 ID
    let myUserId = null;
    try { 
      const t = (req.headers.authorization || '').replace('Bearer ', ''); 
      if (t) myUserId = jwt.verify(t, process.env.JWT_SECRET).openid; 
    } catch (e) {}
    
    // 获取所有已审核通过的用户
    const User = require('../models/User');
    const approvedUsers = await User.find({ status: 'approved' }).select('openid').lean();
    const approvedUserIds = approvedUsers.map(u => u.openid);
    
    // 获取虚拟用户ID
    const virtualUserIds = VirtualUserService.getAllVirtualUsers().map(u => u.openid);
    
    // 合并用户ID列表
    const allUserIds = [...approvedUserIds, ...virtualUserIds];
    
    // 从数据库读取排行榜数据
    const allRecords = await RankingRecord.find({ userId: { $in: allUserIds } }).lean();
    
    const filteredRecords = allRecords.filter(item => {
      return item.hasFutures === true || VirtualUserService.isVirtualUser(item.userId);
    });
    
    // 按收益率排序
    filteredRecords.sort((a, b) => (b[rateField] || 0) - (a[rateField] || 0));
    
    // 添加排名
    const listWithRank = filteredRecords.map((item, index) => {
      let avatarUrl = item.avatar || '';
      if (avatarUrl && avatarUrl.startsWith('/')) {
        avatarUrl = `https://hhghg.exiaztv.cn${avatarUrl}`;
      }
      return {
        rank: index + 1,
        userId: item.userId,
        nickname: item.nickname,
        avatar: avatarUrl,
        exchange: item.exchange,
        totalAssets: parseFloat(item.totalAssets || 0).toFixed(2),
        rate: parseFloat(item[rateField] || 0).toFixed(2),
        days: item[daysField] || 0,
        qualified: (item[daysField] || 0) >= minDays,
        isMe: item.userId === myUserId,
        monthRate: parseFloat(item.monthRate || 0).toFixed(2),
        yearRate: parseFloat(item.yearRate || 0).toFixed(2),
        totalRate: parseFloat(item.totalRate || 0).toFixed(2)
      };
    });
    
    // 返回前20名
    const top20List = listWithRank.slice(0, 20);
    
    console.log(`[Ranking] ${period} 榜返回 ${top20List.length} 条数据`);
    
    res.json({ list: top20List, total: top20List.length });
  } catch(e) { 
    console.error('[Ranking] realtime-list 错误:', e);
    res.status(500).json({error:e.message}); 
  }
});

// GET /api/ranking/my-rank  — 获取我的排名（从数据库读取）
router.get('/my-rank', auth, async (req, res) => {
  try {
    const { period='month' } = req.query;
    const result = await RankingService.getMyRank(req.userId, period);
    res.json(result);
  } catch(e) { res.status(500).json({error:e.message}); }
});

// GET /api/ranking/my-data — 获取当前用户的所有数据（统一接口，主动刷新）
router.get('/my-data', auth, async (req, res) => {
  try {
    // 检查缓存是否过期（5 分钟）
    let cachedData = getCachedData(req.userId);
    const cacheExpired = !cachedData;
    
    if (cacheExpired) {
      console.log('[Ranking] my-data 缓存过期，从平台刷新数据');
      // 调用 assets.js 的实时刷新逻辑
      const { ApiConfig, RankingRecord, AssetSnapshot } = require('../models/index');
      const CryptoUtil = require('../utils/crypto');
      const ExchangeService = require('../services/exchangeService');
      const dayjs = require('dayjs');
      const User = require('../models/User');
      
      // 获取用户信息
      const userInfo = await User.findOne({ openid: req.userId }).select('nickname avatar exchange').lean();
      
      const configs = await ApiConfig.find({ userId: req.userId, isValid: true });
      if (!configs.length) {
        return res.json({ success: false, message: '未配置 API', hasApiConfig: false, totalAssets: 0, holdings: [] });
      }
      
      let totalAssets = 0;
      let totalNetDeposit = 0;
      let totalUnrealizedProfit = 0;
      let totalRealizedPnl = 0;
      let hasFutures = false;
      const newHoldings = [];
      
      const firstSnapForSince = await AssetSnapshot.findOne({ userId: req.userId }).sort({ date: 1 }).lean();
      let since = 0;
      if (firstSnapForSince) {
        if (firstSnapForSince.date === 'INITIAL' && firstSnapForSince.createdAt) {
          since = new Date(firstSnapForSince.createdAt).getTime();
        } else {
          since = new Date(firstSnapForSince.date).getTime();
        }
        if (isNaN(since)) {
          const sinceUser = await User.findOne({ openid: req.userId });
          since = sinceUser ? new Date(sinceUser.createdAt).getTime() : 0;
        }
      }
      
      // 超时包装函数
      const withTimeout = (promise, ms) => {
        return Promise.race([
          promise,
          new Promise((_, reject) => setTimeout(() => reject(new Error('请求超时')), ms))
        ]);
      };
      
      for (const config of configs) {
        try {
          const apiKey = CryptoUtil.decrypt(config.apiKey);
          const secretKey = CryptoUtil.decrypt(config.secretKey);
          const passphrase = config.passphrase ? CryptoUtil.decrypt(config.passphrase) : '';
          
          // 添加60秒超时（代理连接不稳定需要更长时间）
          const balances = await withTimeout(
            ExchangeService.getBalances(config.exchange, apiKey, secretKey, passphrase),
            60000
          );
          if (balances.totalUnrealizedProfit) {
            totalUnrealizedProfit += balances.totalUnrealizedProfit;
          }
          if (balances.totalRealizedPnl !== undefined) {
            totalRealizedPnl += balances.totalRealizedPnl;
          }
          for (const b of balances) {
            if (b.valueUSDT > 0.01) {
              const holding = {
                symbol: b.symbol,
                platform: ExchangeService.getPublicExchangeId(config.exchange),
                amount: b.amount,
                price: b.price,
                value: b.valueUSDT,
                account: b.account || 'spot'
              };
              if (b.account === 'futures' || b.account === 'contract') {
                if (b.side !== 'BALANCE' && b.side !== 'NONE') {
                  hasFutures = true;
                }
                holding.side = b.side;
                holding.entryPrice = b.entryPrice;
                holding.markPrice = b.markPrice;
                holding.leverage = b.leverage;
                holding.unrealizedProfit = b.unrealizedProfit;
                holding.roe = b.roe;
                holding.notional = b.notional;
                holding.liquidationPrice = b.liquidationPrice;
                holding.margin = b.margin;
              }
              newHoldings.push(holding);
              if (b.account !== 'futures' || b.side === 'BALANCE' || b.side === 'NONE') {
                totalAssets += b.valueUSDT;
              }
            }
          }
          
          if (since > 0) {
            const netDeposit = await ExchangeService.getNetDeposit(config.exchange, apiKey, secretKey, passphrase, since);
            totalNetDeposit += netDeposit;
          }
        } catch (e) {
          console.error(`[Ranking] ${config.exchange} API 失败:`, e.message);
          // 不再因为网络问题设置 isValid: false
          // 只有 API 密钥错误时才应该标记为无效
          if (e.message && (e.message.includes('Invalid API') || e.message.includes('Unauthorized') || e.message.includes('Invalid signature'))) {
            await ApiConfig.updateOne({ _id: config._id }, { isValid: false });
          }
        }
      }
      
      // 计算收益率（基金净值法）
      const today = dayjs().format('YYYY-MM-DD');
      const monthStart = dayjs(today).startOf('month').format('YYYY-MM-DD');
      const yearStart = dayjs(today).startOf('year').format('YYYY-MM-DD');
      
      const allSnaps = await AssetSnapshot.find({ userId: req.userId }).sort({ date: 1 }).lean();
      
      // 如果获取数据失败（totalAssets=0 且没有holdings），使用之前的数据
      if (totalAssets === 0 && newHoldings.length === 0 && allSnaps && allSnaps.length > 0) {
        const regularSnaps = allSnaps.filter(s => s.date !== 'INITIAL');
        const latestSnap = regularSnaps.length > 0 ? regularSnaps[regularSnaps.length - 1] : null;
        if (latestSnap && latestSnap.totalAssets > 0) {
          console.log(`[Ranking] API获取失败，使用之前的数据: ${latestSnap.totalAssets}`);
          const record = await RankingRecord.findOne({ userId: req.userId }).lean();
          cachedData = {
            holdings: latestSnap.holdings || [],
            totalAssets: latestSnap.totalAssets.toFixed(2),
            profitAmount: record?.profitAmount || 0,
            totalRate: record?.totalRate || 0,
            monthRate: record?.monthRate || 0,
            yearRate: record?.yearRate || 0
          };
          setCachedData(req.userId, cachedData);
        }
      }
      
      let rates = { profitAmount: 0, cumRate: 0, monthRate: 0, yearRate: 0 };
      if (allSnaps && allSnaps.length > 0) {
        // 找到初始快照（date = 'INITIAL'）和最新的普通快照
        const initialSnap = allSnaps.find(s => s.date === 'INITIAL') || allSnaps[0];
        const regularSnaps = allSnaps.filter(s => s.date !== 'INITIAL');
        const latestSnap = regularSnaps.length > 0 ? regularSnaps[regularSnaps.length - 1] : initialSnap;
        
        // 基金净值法计算收益率
        // 如果初始资产为0，使用当前资产作为初始资产（首次充值的情况）
        const initialAssets = initialSnap.totalAssets || totalAssets;
        let shares = latestSnap.shares || initialSnap.shares || initialAssets;
        // 如果份额为0，使用当前资产作为份额
        if (shares <= 0) {
          shares = totalAssets;
          console.log(`[Ranking] 初始份额为0，使用当前资产作为份额: ${shares.toFixed(2)}`);
        }
        const snapNetDeposit = latestSnap.netDeposit || 0;
        const snapUnrealizedProfit = latestSnap.unrealizedProfit || 0;
        const snapRealizedPnl = latestSnap.realizedPnl || 0;

        console.log(`[Ranking] 计算收益率: 初始资产=${initialAssets}, 快照资产=${latestSnap.totalAssets}, 当前资产=${totalAssets}`);
        console.log(`[Ranking] 快照未实现盈亏=${snapUnrealizedProfit.toFixed(2)}, 当前未实现盈亏=${totalUnrealizedProfit.toFixed(2)}`);
        console.log(`[Ranking] 快照已实现盈亏=${snapRealizedPnl.toFixed(2)}, 当前已实现盈亏=${totalRealizedPnl.toFixed(2)}`);

        const netDepositChange = totalNetDeposit - snapNetDeposit;
        
        const assetChange = totalAssets - latestSnap.totalAssets;
        const realizedPnlChange = totalRealizedPnl - snapRealizedPnl;
        
        const currentHoldingsPnl = newHoldings.reduce((sum, h) => {
          if ((h.account === 'futures' || h.account === 'contract') && h.side !== 'BALANCE' && h.side !== 'NONE') {
            return sum + (h.unrealizedProfit || 0);
          }
          return sum;
        }, 0);
        const prevHoldingsPnl = (latestSnap.holdings || []).reduce((sum, h) => {
          if ((h.account === 'futures' || h.account === 'contract') && h.side !== 'BALANCE' && h.side !== 'NONE') {
            return sum + (h.unrealizedProfit || 0);
          }
          return sum;
        }, 0);
        const holdingsPnlChange = currentHoldingsPnl - prevHoldingsPnl;
        
        const isFirstRefresh = regularSnaps.length === 0;
        
        let adjustedNetDepositChange = 0;
        
        if (Math.abs(totalNetDeposit) < 0.01) {
          if (isFirstRefresh) {
            if (assetChange > 0) {
              const depositFromHoldings = assetChange - currentHoldingsPnl;
              adjustedNetDepositChange = Math.max(0, depositFromHoldings);
              console.log(`[Ranking] 首次刷新，资产增加${assetChange.toFixed(2)}，持仓盈亏${currentHoldingsPnl.toFixed(2)}，推断充值${adjustedNetDepositChange.toFixed(2)}`);
            } else {
              adjustedNetDepositChange = 0;
              console.log(`[Ranking] 首次刷新，资产减少${Math.abs(assetChange).toFixed(2)}，视为亏损`);
            }
          } else {
            const impliedDeposit = assetChange - realizedPnlChange - holdingsPnlChange;
            console.log(`[Ranking] 资产变化=${assetChange.toFixed(2)}, 已实现盈亏变化=${realizedPnlChange.toFixed(2)}, 持仓盈亏变化=${holdingsPnlChange.toFixed(2)}`);
            console.log(`[Ranking] 推断净充值=${impliedDeposit.toFixed(2)}`);
            
            if (impliedDeposit > 1) {
              adjustedNetDepositChange = impliedDeposit;
              console.log(`[Ranking] 推断充值${impliedDeposit.toFixed(2)}`);
            } else {
              adjustedNetDepositChange = 0;
              console.log(`[Ranking] 资产变化≈盈亏变化，视为正常盈亏，无充值`);
            }
          }
        } else {
          adjustedNetDepositChange = netDepositChange;
          console.log(`[Ranking] API净充值变化: ${netDepositChange.toFixed(2)}`);
        }
        
        // 累计净充值 = 快照净充值 + 本次变化
        const accumulatedNetDeposit = snapNetDeposit + adjustedNetDepositChange;

        // 只根据外部充值/提现调整份额
        if (Math.abs(adjustedNetDepositChange) > 0.01) {
          const currentNav = latestSnap.nav || 1;
          if (adjustedNetDepositChange > 0) {
            const newShares = adjustedNetDepositChange / currentNav;
            shares = shares + newShares;
            console.log(`[Ranking] 外部充值 ${adjustedNetDepositChange.toFixed(2)}，增加份额 ${newShares.toFixed(4)}，总份额 ${shares.toFixed(4)}`);
          } else {
            const exitShares = Math.abs(adjustedNetDepositChange) / currentNav;
            shares = Math.max(shares - exitShares, 1);
            console.log(`[Ranking] 外部提现 ${Math.abs(adjustedNetDepositChange).toFixed(2)}，减少份额 ${exitShares.toFixed(4)}，总份额 ${shares.toFixed(4)}`);
          }
        } else {
          console.log(`[Ranking] 净充值无变化，使用快照份额: ${shares.toFixed(4)}`);
        }

        const nav = shares > 0 ? totalAssets / shares : 1;
        const cumRate = ((nav - 1) / 1) * 100;
        console.log(`[Ranking] 计算结果: 份额=${shares.toFixed(4)}, 净值=${nav.toFixed(4)}, 收益率=${cumRate.toFixed(2)}%`);
        
        const cumProfit = totalAssets - initialAssets - accumulatedNetDeposit;
        
        const dateSnaps = allSnaps.filter(s => s.date !== 'INITIAL').sort((a, b) => a.date.localeCompare(b.date));
        let monthRate = cumRate;
        const monthBase = dateSnaps.find(s => s.date >= monthStart && s.date < today);
        console.log(`[Ranking] 月榜计算: monthStart=${monthStart}, today=${today}, monthBase=${monthBase ? monthBase.date + ', nav=' + monthBase.nav : 'null'}`);
        if (monthBase && monthBase.nav) {
          monthRate = ((nav - monthBase.nav) / monthBase.nav) * 100;
          console.log(`[Ranking] 月榜收益率: nav=${nav}, monthBase.nav=${monthBase.nav}, monthRate=${monthRate.toFixed(2)}%`);
        }
        
        let yearRate = cumRate;
        const yearStartSnap = allSnaps.find(s => s.date === yearStart);
        if (yearStartSnap && yearStartSnap.nav) {
          yearRate = ((nav - yearStartSnap.nav) / yearStartSnap.nav) * 100;
          console.log(`[Ranking] 年榜收益率(年初快照): nav=${nav}, yearStartSnap.nav=${yearStartSnap.nav}, yearRate=${yearRate.toFixed(2)}%`);
        } else {
          console.log(`[Ranking] 年榜收益率(使用INITIAL): nav=${nav}, initialSnap.nav=${initialSnap.nav}, yearRate=${yearRate.toFixed(2)}%`);
        }
        
        rates = {
          profitAmount: +cumProfit.toFixed(2),
          cumRate: +cumRate.toFixed(2),
          monthRate: +monthRate.toFixed(2),
          yearRate: +yearRate.toFixed(2)
        };
        
        // 只有当 totalAssets > 0 时才更新快照
        if (totalAssets > 0) {
          const todayStr = new Date().toISOString().split('T')[0];
          await AssetSnapshot.findOneAndUpdate(
            { userId: req.userId, date: todayStr },
            {
              userId: req.userId,
              date: todayStr,
              totalAssets,
              netDeposit: accumulatedNetDeposit,
              unrealizedProfit: totalUnrealizedProfit,
              realizedPnl: totalRealizedPnl,
              shares,
              nav,
              cumRate,
              holdings: newHoldings,
              updatedAt: new Date()
            },
            { upsert: true }
          );
          console.log(`[Ranking] 已更新今日快照: 资产=${totalAssets.toFixed(2)}, 未实现盈亏=${totalUnrealizedProfit.toFixed(2)}, 已实现盈亏=${totalRealizedPnl.toFixed(2)}, 份额=${shares.toFixed(4)}, 净值=${nav.toFixed(4)}, 累计净充值=${accumulatedNetDeposit.toFixed(2)}`);
          
          // 更新 RankingRecord
          const [monthDays, yearDays, totalDays] = await Promise.all([
            AssetSnapshot.distinct('date', { userId: req.userId, date: { $gte: monthStart, $lte: today, $ne: 'INITIAL' } }).then(dates => dates.length),
            AssetSnapshot.distinct('date', { userId: req.userId, date: { $gte: yearStart, $lte: today, $ne: 'INITIAL' } }).then(dates => dates.length),
            AssetSnapshot.distinct('date', { userId: req.userId, date: { $ne: 'INITIAL' } }).then(dates => dates.length)
          ]);
          
          const existingRecord = await RankingRecord.findOne({ userId: req.userId }).lean();
          const finalHasFutures = hasFutures || (existingRecord?.hasFutures === true);
          
          const firstSnap = await AssetSnapshot.findOne({ userId: req.userId, date: 'INITIAL' }).lean();
          const initAssets = (firstSnap && firstSnap.totalAssets > 0) ? firstSnap.totalAssets : totalAssets;
          
          let monthBaseAssets = initAssets;
          const monthStartSnap = await AssetSnapshot.findOne({ userId: req.userId, date: monthStart }).lean();
          if (monthStartSnap && monthStartSnap.totalAssets > 0) {
            monthBaseAssets = monthStartSnap.totalAssets;
          } else {
            const firstMonthSnap = await AssetSnapshot.findOne({
              userId: req.userId,
              date: { $gte: monthStart, $ne: 'INITIAL' }
            }).sort({ date: 1 }).lean();
            if (firstMonthSnap && firstMonthSnap.totalAssets > 0) {
              monthBaseAssets = firstMonthSnap.totalAssets;
            }
          }
          
          let yearBaseAssets = initAssets;
          const yearStartSnap = await AssetSnapshot.findOne({ userId: req.userId, date: yearStart }).lean();
          if (yearStartSnap && yearStartSnap.totalAssets > 0) {
            yearBaseAssets = yearStartSnap.totalAssets;
          }
          
          await RankingRecord.findOneAndUpdate(
            { userId: req.userId },
            { $set: { 
              nickname: userInfo?.nickname || '',
              avatar: userInfo?.avatar || '',
              exchange: userInfo?.exchange || '',
              hasFutures: finalHasFutures,
              totalAssets, 
              profitAmount: rates.profitAmount,
              monthRate: rates.monthRate, 
              monthDays, 
              monthBaseAssets,
              yearRate: rates.yearRate,
              yearDays, 
              yearBaseAssets,
              totalRate: rates.cumRate, 
              totalDays, 
              totalBaseAssets: initAssets,
              updatedAt: new Date() 
            }},
            { upsert: true }
          );
          
          console.log(`[Ranking] my-data 已更新数据库：totalAssets=${totalAssets.toFixed(2)}, cumRate=${rates.cumRate.toFixed(2)}%`);
        } else {
          console.log(`[Ranking] totalAssets=0，跳过更新数据库，保留之前的数据`);
        }
      }
      
      cachedData = {
        holdings: newHoldings,
        totalAssets: totalAssets.toFixed(2),
        profitAmount: rates.profitAmount,
        totalRate: rates.cumRate,
        monthRate: rates.monthRate,
        yearRate: rates.yearRate
      };
      setCachedData(req.userId, cachedData);
      console.log(`[Ranking] my-data 已刷新缓存，holdings: ${newHoldings.length}, totalAssets: ${totalAssets.toFixed(2)}`);
    }
    
    const holdings = cachedData.holdings;
    
    const snapshots = await AssetSnapshot.find({ userId: req.userId }).sort({ date: 1 }).lean();
    
    const record = await RankingRecord.findOne({ userId: req.userId }).lean();
    const [monthRank, yearRank, totalRank, top3] = await Promise.all([
      RankingService.getMyRank(req.userId, 'month'),
      RankingService.getMyRank(req.userId, 'year'),
      RankingService.getMyRank(req.userId, 'total'),
      RankingService.getTop3()
    ]);

    console.log(`[Ranking] my-data 返回：holdings=${holdings.length}, snapshots=${snapshots.length}`);

    res.json({
      success: true,
      totalPoints: cachedData.totalAssets || record?.totalAssets || '0.00',
      profitPoints: cachedData.profitAmount || record?.profitAmount || '0.00',
      profitRate: cachedData.totalRate || record?.totalRate || '0.00',
      monthRate: cachedData.monthRate || record?.monthRate || '0.00',
      monthDays: record?.monthDays || 0,
      monthRank: monthRank?.rank || 0,
      yearRate: cachedData.yearRate || record?.yearRate || '0.00',
      yearDays: record?.yearDays || 0,
      yearRank: yearRank?.rank || 0,
      totalRate: cachedData.totalRate || record?.totalRate || '0.00',
      totalDays: record?.totalDays || 0,
      totalRank: totalRank?.rank || 0,
      holdings,
      snapshots,
      rankings: {
        monthRankings: top3.month || [],
        yearRankings: top3.year || [],
        totalRankings: top3.total || []
      }
    });
  } catch(e) { 
    console.error('[Ranking] my-data error:', e);
    res.status(500).json({error:e.message}); 
  }
});

// GET /api/ranking/user/:userId — 获取指定用户的排名数据
router.get('/user/:userId', async (req, res) => {
  try {
    const { userId } = req.params;
    
    if (VirtualUserService.isVirtualUser(userId)) {
      const assets = await VirtualUserService.getVirtualUserAssets(userId);
      const info = await VirtualUserService.getStrategyInfo(userId);
      const record = await RankingRecord.findOne({ userId }).lean();
      
      const [monthRank, yearRank, totalRank] = await Promise.all([
        RankingService.getMyRank(userId, 'month'),
        RankingService.getMyRank(userId, 'year'),
        RankingService.getMyRank(userId, 'total')
      ]);
      
      const snapshots = await AssetSnapshot.find({ userId })
        .sort({ date: 1 })
        .select('date cumRate totalAssets holdings')
        .lean();
      
      return res.json({
        success: true,
        avatar: record?.avatar && !record.avatar.startsWith('http') 
          ? `https://hhghg.exiaztv.cn${record.avatar}` 
          : (record?.avatar || ''),
        nickname: record?.nickname || '',
        totalAssets: record?.totalAssets || assets?.totalAssets || 0,
        profitAmount: record?.profitAmount || 0,
        monthRate: record?.monthRate || 0,
        monthDays: record?.monthDays || 0,
        monthRank: monthRank?.rank || 0,
        yearRate: record?.yearRate || 0,
        yearDays: record?.yearDays || 0,
        yearRank: yearRank?.rank || 0,
        totalRate: record?.totalRate || 0,
        totalDays: record?.totalDays || 0,
        totalRank: totalRank?.rank || 0,
        holdings: assets?.holdings || [],
        snapshots
      });
    }
    
    const record = await RankingRecord.findOne({ userId }).lean();
    if (!record) {
      return res.json({ success: false, error: '用户不存在' });
    }
    
    const [monthRank, yearRank, totalRank] = await Promise.all([
      RankingService.getMyRank(userId, 'month'),
      RankingService.getMyRank(userId, 'year'),
      RankingService.getMyRank(userId, 'total')
    ]);

    const snapshots = await AssetSnapshot.find({ userId })
      .sort({ date: 1 })
      .select('date cumRate totalAssets holdings')
      .lean();

    const latestSnapshot = await AssetSnapshot.findOne({ userId, date: { $ne: 'INITIAL' } })
      .sort({ date: -1 })
      .select('holdings')
      .lean();

    res.json({
      success: true,
      totalAssets: record.totalAssets || '0.00',
      profitAmount: record.profitAmount || 0,
      monthRate: record.monthRate || '0.00',
      monthDays: record.monthDays || 0,
      monthRank: monthRank?.rank || 0,
      yearRate: record.yearRate || '0.00',
      yearDays: record.yearDays || 0,
      yearRank: yearRank?.rank || 0,
      totalRate: record.totalRate || '0.00',
      totalDays: record.totalDays || 0,
      totalRank: totalRank?.rank || 0,
      holdings: latestSnapshot?.holdings || [],
      snapshots: snapshots || []
    });
  } catch(e) { 
    console.error('[Ranking] user error:', e);
    res.status(500).json({error:e.message}); 
  }
});

module.exports = router;
module.exports.setCachedData = setCachedData;
module.exports.getCachedData = getCachedData;
