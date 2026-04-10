const express       = require('express');
const router        = express.Router();
const auth          = require('../middleware/auth');
const AssetSnapshot = require('../models/AssetSnapshot');
const User          = require('../models/User');
const dayjs         = require('dayjs');
const VirtualUserService = require('../services/virtualUserService');

// 实时数据缓存（5 秒过期）
const realtimeCache = new Map();

// GET /api/assets/my
router.get('/my', auth, async (req, res) => {
  try {
    const { ApiConfig } = require('../models/index');
    const apiCount = await ApiConfig.countDocuments({ userId: req.userId, isValid: true });
    if (apiCount === 0) {
      return res.json({ hasApiConfig: false, totalAssets: 0, holdings: [], snapshots: [] });
    }
    await _sendUserAssets(req.userId, res);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/assets/user/:userId
router.get('/user/:userId', async (req, res) => {
  try {
    if (VirtualUserService.isVirtualUser(req.params.userId)) {
      const assets = await VirtualUserService.getVirtualUserAssets(req.params.userId);
      return res.json({
        hasApiConfig: true,
        totalAssets: assets?.totalAssets || 0,
        profitAmount: assets?.totalPnL || 0,
        profitRate: assets?.stats?.totalReturn || 0,
        holdings: assets?.holdings || []
      });
    }
    
    const user = await User.findOne({ openid: req.params.userId, status: 'approved' });
    if (!user) return res.status(404).json({ error: '用户不存在' });
    await _sendUserAssets(req.params.userId, res, user.nickname);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/assets/user-realtime/:userId
// 获取用户实时资产（从 API 刷新，同时更新快照和排行榜）
router.get('/user-realtime/:userId', async (req, res) => {
  try {
    const user = await User.findOne({ openid: req.params.userId, status: 'approved' });
    if (!user) return res.status(404).json({ error: '用户不存在' });
    
    const { ApiConfig, RankingRecord } = require('../models/index');
    const CryptoUtil = require('../utils/crypto');
    const ExchangeService = require('../services/exchangeService');
    
    const configs = await ApiConfig.find({ userId: req.params.userId, isValid: true });
    if (!configs.length) {
      return res.json({ success: false, message: '未配置 API', hasApiConfig: false, totalAssets: 0, holdings: [] });
    }
    
    let totalAssets = 0;
    const holdings = [];
    
    for (const config of configs) {
      try {
        const apiKey = CryptoUtil.decrypt(config.apiKey);
        const secretKey = CryptoUtil.decrypt(config.secretKey);
        const passphrase = config.passphrase ? CryptoUtil.decrypt(config.passphrase) : '';
        
        const balances = await ExchangeService.getBalances(config.exchange, apiKey, secretKey, passphrase);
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
            holdings.push(holding);
            if (b.account !== 'futures' || b.side === 'BALANCE' || b.side === 'NONE') {
              totalAssets += b.valueUSDT;
            }
          }
        }
      } catch (e) {
        console.error(`[Realtime] ${config.exchange} API 失败:`, e.message);
        // 不再因为网络问题设置 isValid: false
        if (e.message && (e.message.includes('Invalid API') || e.message.includes('Unauthorized') || e.message.includes('Invalid signature'))) {
          await ApiConfig.updateOne({ _id: config._id }, { isValid: false });
        }
      }
    }
    
    if (totalAssets === 0) {
      return res.json({ success: false, message: '总积分为 0', hasApiConfig: true, totalPoints: 0, holdings: [] });
    }
    
    // 计算收益率
    const record = await RankingRecord.findOne({ userId: req.params.userId }).lean();
    
    res.json({
      success: true,
      totalPoints: +totalAssets.toFixed(2),
      monthRate: record?.monthRate ? +parseFloat(record.monthRate).toFixed(2) : 0,
      yearRate: record?.yearRate ? +parseFloat(record.yearRate).toFixed(2) : 0,
      totalRate: record?.totalRate ? +parseFloat(record.totalRate).toFixed(2) : 0,
      holdings
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/assets/realtime
// 获取实时资产（从 API 刷新，同时更新快照和排行榜）
router.get('/realtime', auth, async (req, res) => {
  try {
    const { ApiConfig, RankingRecord } = require('../models/index');
    const CryptoUtil = require('../utils/crypto');
    const ExchangeService = require('../services/exchangeService');
    
    const configs = await ApiConfig.find({ userId: req.userId, isValid: true });
    if (!configs.length) {
      return res.json({ success: false, message: '未配置 API', hasApiConfig: false, totalAssets: 0, holdings: [] });
    }
    
    let totalAssets = 0;
    let totalNetDeposit = 0;
    let hasFutures = false;
    const holdings = [];
    
    const firstSnap = await AssetSnapshot.findOne({ userId: req.userId }).sort({ date: 1 }).lean();
    let since = 0;
    if (firstSnap) {
      if (firstSnap.date === 'INITIAL' && firstSnap.createdAt) {
        since = new Date(firstSnap.createdAt).getTime();
      } else {
        since = new Date(firstSnap.date).getTime();
      }
      if (isNaN(since)) {
        const sinceUser = await User.findOne({ openid: req.userId });
        since = sinceUser ? new Date(sinceUser.createdAt).getTime() : 0;
      }
    }
    
    for (const config of configs) {
      try {
        const apiKey = CryptoUtil.decrypt(config.apiKey);
        const secretKey = CryptoUtil.decrypt(config.secretKey);
        const passphrase = config.passphrase ? CryptoUtil.decrypt(config.passphrase) : '';
        
        const balances = await ExchangeService.getBalances(config.exchange, apiKey, secretKey, passphrase);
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
            holdings.push(holding);
            if (b.account !== 'futures' || b.side === 'BALANCE' || b.side === 'NONE') {
              totalAssets += b.valueUSDT;
            }
          }
        }
        
        if (firstSnap) {
          const netDeposit = await ExchangeService.getNetDeposit(config.exchange, apiKey, secretKey, passphrase, since);
          totalNetDeposit += netDeposit;
          console.log(`[Realtime] ${config.exchange} 净充值：$${netDeposit.toFixed(2)}`);
        } else {
          console.log(`[Realtime] ${config.exchange} 首次使用，净充值=0`);
        }
      } catch (e) {
        console.error(`[Realtime] ${config.exchange} API 失败:`, e.message);
        // 不再因为网络问题设置 isValid: false
        if (e.message && (e.message.includes('Invalid API') || e.message.includes('Unauthorized') || e.message.includes('Invalid signature'))) {
          await ApiConfig.updateOne({ _id: config._id }, { isValid: false });
        }
      }
    }
    
    console.log(`[Realtime] 总资产：$${totalAssets.toFixed(2)}, 总净充值：$${totalNetDeposit.toFixed(2)}`);
    
    if (totalAssets === 0 && holdings.length === 0) {
      return res.json({ success: false, message: 'API 请求失败，请稍后重试', hasApiConfig: true, totalAssets: 0, holdings: [] });
    }

    // 计算各维度收益率（不依赖快照）
    const rates = await _calcRates(req.userId, totalAssets, totalNetDeposit);
    console.log(`[Realtime] 收益率计算结果：累计=${rates.cumRate.toFixed(2)}% 月=${rates.monthRate.toFixed(2)}% 年=${rates.yearRate.toFixed(2)}%`);

    // 更新 RankingRecord（首页/排行榜数据来源）
    const user = await User.findOne({ openid: req.userId });
    if (user) {
      const today = dayjs().format('YYYY-MM-DD');
      const d = dayjs(today);
      const monthStart = d.startOf('month').format('YYYY-MM-DD');
      const yearStart = d.startOf('year').format('YYYY-MM-DD');
      
      // 统计天数：直接使用 AssetSnapshot 记录数
      const [monthDays, yearDays, totalDays] = await Promise.all([
        AssetSnapshot.distinct('date', { userId: req.userId, date: { $gte: monthStart, $lte: today, $ne: 'INITIAL' } }).then(dates => dates.length),
        AssetSnapshot.distinct('date', { userId: req.userId, date: { $gte: yearStart,  $lte: today, $ne: 'INITIAL' } }).then(dates => dates.length),
        AssetSnapshot.distinct('date', { userId: req.userId, date: { $ne: 'INITIAL' } }).then(dates => dates.length)
      ]);
      
      const existingRecord = await RankingRecord.findOne({ userId: req.userId }).lean();
      const finalHasFutures = hasFutures || (existingRecord?.hasFutures === true);
      
      // 获取月榜/年榜基准资产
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
          userId: req.userId, 
          nickname: user.nickname, 
          avatar: user.avatar, 
          exchange: user.exchange,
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
      
      // 强制刷新排行榜缓存，确保数据同步
      const RankingService = require('../services/rankingService');
      await RankingService.refreshUserAssets(req.userId, true);
      console.log(`[Realtime] 已强制刷新用户 ${req.userId} 的排行榜缓存`);
    }

    const record = await RankingRecord.findOne({ userId: req.userId }).lean();
    
    // 缓存实时数据（5 秒过期）
    const cacheData = {
      totalAssets,
      monthRate: record?.monthRate || 0,
      yearRate: record?.yearRate || 0,
      cumRate: record?.totalRate || 0,
      monthDays: record?.monthDays || 0,
      yearDays: record?.yearDays || 0,
      timestamp: Date.now()
    };
    realtimeCache.set(req.userId, cacheData);
    
    // 获取排名数据和排行榜 Top20
    const RankingService = require('../services/rankingService');
    const [monthRank, yearRank, totalRank, top3] = await Promise.all([
      RankingService.getMyRank(req.userId, 'month'),
      RankingService.getMyRank(req.userId, 'year'),
      RankingService.getMyRank(req.userId, 'total'),
      RankingService.getTop3()
    ]);

    res.json({
      success: true, hasApiConfig: true,
      totalAssets:  +totalAssets.toFixed(2),
      profitAmount: record?.profitAmount || 0,
      profitRate:   record?.totalRate || 0,
      monthRate:    record?.monthRate || 0,
      monthDays:    record?.monthDays || 0,
      monthRank:    monthRank?.rank || 0,
      yearRate:     record?.yearRate || 0,
      yearDays:     record?.yearDays  || 0,
      yearRank:     yearRank?.rank || 0,
      totalRate:    record?.totalRate || 0,
      totalDays:    record?.totalDays || 0,
      totalRank:    totalRank?.rank || 0,
      rankings: {
        monthRankings: top3.month || [],
        yearRankings: top3.year || [],
        totalRankings: top3.total || []
      },
      holdings
    });
    
    // 同步持仓缓存到 ranking.js（供 /ranking/my-data 使用）
    const RankingRoutes = require('./ranking');
    const { setCachedData } = require('./ranking');
    if (typeof setCachedData === 'function') {
      setCachedData(req.userId, {
        holdings,
        totalAssets: totalAssets.toFixed(2),
        profitAmount: rates.profitAmount,
        totalRate: rates.cumRate,
        monthRate: rates.monthRate,
        yearRate: rates.yearRate
      });
      console.log(`[Realtime] 已同步缓存到 ranking，count: ${holdings.length}`);
    }
  } catch (e) {
    console.error('[Realtime] error:', e);
    res.status(500).json({ error: e.message });
  }
});

// ─── 计算各维度收益率 ────────────────────────────────────────────
// 实时计算收益率：直接从 API 获取实时数据，不依赖历史快照
async function _calcRates(userId, currentAssets, totalNetDeposit) {
  const today = dayjs().format('YYYY-MM-DD');
  const monthStart = dayjs(today).startOf('month').format('YYYY-MM-DD');
  const yearStart = dayjs(today).startOf('year').format('YYYY-MM-DD');

  const allSnaps = await AssetSnapshot.find({ userId }).sort({ date: 1 }).lean();

  if (!allSnaps || allSnaps.length === 0) {
    console.log(`[RateCalc] 用户 ${userId} 首次使用，记录初始资产：${currentAssets.toFixed(2)} USDT`);
    return { 
      profitAmount: 0, 
      cumRate: 0, 
      monthRate: 0, 
      yearRate: 0, 
      initAssets: currentAssets 
    };
  }
  
  const initialSnap = allSnaps.find(s => s.date === 'INITIAL');
  const initAssets = initialSnap ? initialSnap.totalAssets : allSnaps[0].totalAssets;
  const cumProfit = currentAssets - initAssets - totalNetDeposit;
  const cumRate = initAssets > 0 ? (cumProfit / initAssets) * 100 : 0;
  
  const dateSnaps = allSnaps.filter(s => s.date !== 'INITIAL').sort((a, b) => a.date.localeCompare(b.date));
  const latestSnap = dateSnaps.length > 0 ? dateSnaps[dateSnaps.length - 1] : null;
  const currentNav = latestSnap?.nav || 1;
  
  let monthRate = cumRate;
  const monthBase = dateSnaps.find(s => s.date >= monthStart && s.date < today);
  if (monthBase && monthBase.nav) {
    monthRate = ((currentNav - monthBase.nav) / monthBase.nav) * 100;
  }

  let yearRate = cumRate;
  const yearStartSnap = allSnaps.find(s => s.date === yearStart);
  if (yearStartSnap && yearStartSnap.nav) {
    yearRate = ((currentNav - yearStartSnap.nav) / yearStartSnap.nav) * 100;
  }
  
  console.log(`[RateCalc] 用户 ${userId} 收益率计算:`);
  console.log(`  - 当前资产：${currentAssets.toFixed(2)} USDT`);
  console.log(`  - 初始资产：${initAssets.toFixed(2)} USDT`);
  console.log(`  - 总净充值：${totalNetDeposit.toFixed(2)} USDT`);
  console.log(`  - 收益金额：${cumProfit.toFixed(2)} USDT`);
  console.log(`  - 收益率：累计=${cumRate.toFixed(2)}% 月=${monthRate.toFixed(2)}% 年=${yearRate.toFixed(2)}%`);
  
  return { 
    profitAmount: +cumProfit.toFixed(2), 
    cumRate: +cumRate.toFixed(2), 
    monthRate: +monthRate.toFixed(2), 
    yearRate: +yearRate.toFixed(2), 
    initAssets 
  };
}

// ─── /my 和 /user/:id 共用 ───────────────────────────────────────
async function _sendUserAssets(userId, res, nickname = null) {
  const { RankingRecord } = require('../models/index');
  const record = await RankingRecord.findOne({ userId }).lean();
  
  res.json({
    hasApiConfig: true,
    totalAssets: record?.totalAssets || 0,
    profitAmount: 0,
    profitRate: record?.totalRate || 0,
    monthRate: record?.monthRate || 0,
    yearRate: record?.yearRate || 0
  });
}

module.exports = router;
module.exports._calcRates = _calcRates;
