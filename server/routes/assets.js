const express       = require('express');
const router        = express.Router();
const auth          = require('../middleware/auth');
const AssetSnapshot = require('../models/AssetSnapshot');  // 仅用于统计天数
const User          = require('../models/User');
const dayjs         = require('dayjs');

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
              exchange: config.exchange,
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
        await ApiConfig.updateOne({ _id: config._id }, { isValid: false });
      }
    }
    
    if (totalAssets === 0) {
      return res.json({ success: false, message: '总资产为 0', hasApiConfig: true, totalAssets: 0, holdings: [] });
    }
    
    // 计算收益率
    const record = await RankingRecord.findOne({ userId: req.params.userId }).lean();
    
    res.json({
      success: true,
      totalAssets: +totalAssets.toFixed(2),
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
    const holdings = [];
    
    // 获取第一次记录资产的时间，只统计此后的充值/提现
    const firstSnap = await AssetSnapshot.findOne({ userId: req.userId }).sort({ date: 1 }).lean();
    const since = firstSnap ? new Date(firstSnap.date).getTime() : 0;
    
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
              exchange: config.exchange,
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
        
        // 如果是第一次使用（没有快照），不统计净充值（避免历史数据干扰）
        // 只有在有快照记录后，才统计之后的充值/提现
        if (firstSnap) {
          const netDeposit = await ExchangeService.getNetDeposit(config.exchange, apiKey, secretKey, passphrase, since);
          totalNetDeposit += netDeposit;
          console.log(`[Realtime] ${config.exchange} 净充值：$${netDeposit.toFixed(2)}`);
        } else {
          console.log(`[Realtime] ${config.exchange} 首次使用，净充值=0`);
        }
      } catch (e) {
        console.error(`[Realtime] ${config.exchange} API 失败:`, e.message);
        await ApiConfig.updateOne({ _id: config._id }, { isValid: false });
      }
    }
    
    console.log(`[Realtime] 总资产：$${totalAssets.toFixed(2)}, 总净充值：$${totalNetDeposit.toFixed(2)}`);
    
    if (totalAssets === 0 && holdings.length === 0) {
      return res.json({ success: false, message: 'API 请求失败，请检查配置', hasApiConfig: true, totalAssets: 0, holdings: [] });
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
        AssetSnapshot.countDocuments({ userId: req.userId, date: { $gte: monthStart, $lte: today } }),
        AssetSnapshot.countDocuments({ userId: req.userId, date: { $gte: yearStart,  $lte: today } }),
        AssetSnapshot.countDocuments({ userId: req.userId })
      ]);
      
      await RankingRecord.findOneAndUpdate(
        { userId: req.userId },
        { $set: { 
          userId: req.userId, 
          nickname: user.nickname, 
          avatar: user.avatar, 
          exchange: user.exchange,
          totalAssets, 
          monthRate: rates.monthRate, 
          monthDays, 
          yearRate: rates.yearRate,
          yearDays, 
          totalRate: rates.cumRate, 
          totalDays, 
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
      monthRate: rates.monthRate,
      yearRate: rates.yearRate,
      cumRate: rates.cumRate,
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
      profitAmount: +rates.profitAmount.toFixed(2),
      profitRate:   +rates.cumRate.toFixed(2),
      monthRate:    +rates.monthRate.toFixed(2),
      monthDays:    record?.monthDays || 0,
      monthRank:    monthRank?.rank || 0,
      yearRate:     +rates.yearRate.toFixed(2),
      yearDays:     record?.yearDays  || 0,
      yearRank:     yearRank?.rank || 0,
      totalRate:    +rates.cumRate.toFixed(2),
      totalDays:    record?.totalDays || 0,
      totalRank:    totalRank?.rank || 0,
      rankings: {
        monthRankings: top3.month || [],
        yearRankings: top3.year || [],
        totalRankings: top3.total || []
      },
      holdings
    });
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

  // 实时计算，不依赖快照：
  // 1. 累计收益率：基于第一次使用时的资产（从数据库第一条记录获取）
  // 2. 月收益率：每月 1 号清零
  // 3. 年收益率：每年 1 月 1 号清零

  // 获取基准数据（仅用于获取初始资产）
  const [firstSnap] = await Promise.all([
    AssetSnapshot.findOne({ userId }).sort({ date: 1 }).lean()
  ]);

  // 时间加权收益率计算（排除充值和提现影响）
  // 公式：总收益率 = (1 + R1) × (1 + R2) × ... × (1 + Rn) - 1
  
  const allSnaps = await AssetSnapshot.find({ userId }).sort({ date: 1 }).lean();
  
  if (!allSnaps || allSnaps.length === 0) {
    // 第一次使用，记录初始资产
    console.log(`[RateCalc] 用户 ${userId} 首次使用，记录初始资产：${currentAssets.toFixed(2)} USDT`);
    // 初始收益率为 0
    return { 
      profitAmount: 0, 
      cumRate: 0, 
      monthRate: 0, 
      yearRate: 0, 
      initAssets: currentAssets 
    };
  }
  
  // 时间加权收益率计算
  let cumRate = 1; // 累计收益率（连乘形式，初始为 1）
  let prevAssets = allSnaps[0]?.totalAssets || currentAssets;
  let totalProfit = 0; // 总收益金额
  let totalPrincipal = prevAssets; // 总投入本金
  
  for (let i = 1; i < allSnaps.length; i++) {
    const currSnap = allSnaps[i];
    const prevSnap = allSnaps[i - 1];
    
    // 计算阶段的净充值（当前快照的累计充值 - 上次快照的累计充值）
    const netDeposit = (currSnap.netDeposit || 0) - (prevSnap.netDeposit || 0);
    
    // 更新总投入本金
    if (netDeposit > 0) {
      totalPrincipal += netDeposit; // 充值增加本金
    } else if (netDeposit < 0) {
      totalPrincipal += netDeposit; // 提现减少本金
    }
    
    // 阶段收益率 = (当前资产 - 上次资产 - 净充值) / 上次资产
    const stageProfit = currSnap.totalAssets - prevAssets - netDeposit;
    const stageRate = prevAssets > 0 ? stageProfit / prevAssets : 0;
    
    // 累加到总收益
    totalProfit += stageProfit;
    
    // 时间加权：(1 + R1) × (1 + R2) × ...
    cumRate = cumRate * (1 + stageRate);
    
    // 更新上次资产（使用当前资产，作为下一阶段的基准）
    prevAssets = currSnap.totalAssets;
  }
  
  // 计算最后一个阶段（从最后一次快照到现在）
  const lastSnap = allSnaps[allSnaps.length - 1];
  const lastNetDeposit = totalNetDeposit - (lastSnap.netDeposit || 0);
  
  // 更新总投入本金
  if (lastNetDeposit > 0) {
    totalPrincipal += lastNetDeposit;
  } else if (lastNetDeposit < 0) {
    totalPrincipal += lastNetDeposit;
  }
  
  const lastProfit = currentAssets - lastSnap.totalAssets - lastNetDeposit;
  const lastRate = lastSnap.totalAssets > 0 ? lastProfit / lastSnap.totalAssets : 0;
  
  totalProfit += lastProfit;
  cumRate = cumRate * (1 + lastRate) - 1; // 减去 1 得到最终收益率
  
  // 转换为百分比
  const cumRatePercent = cumRate * 100;
  
  console.log(`[RateCalc] 用户 ${userId} 时间加权收益率计算:`);
  console.log(`  - 当前资产：${currentAssets.toFixed(2)} USDT`);
  console.log(`  - 初始资产：${allSnaps[0]?.totalAssets.toFixed(2)} USDT`);
  console.log(`  - 总投入本金：${totalPrincipal.toFixed(2)} USDT`);
  console.log(`  - 总净充值：${totalNetDeposit.toFixed(2)} USDT`);
  console.log(`  - 收益金额：${totalProfit.toFixed(2)} USDT`);
  console.log(`  - 时间加权收益率：${cumRatePercent.toFixed(2)}%`);
  
  // 月收益率和年收益率使用相同的逻辑
  let monthRate = cumRatePercent;
  let yearRate = cumRatePercent;
  
  console.log(`[RateCalc] 用户 ${userId} 收益率计算（时间加权）:`);
  console.log(`  - 当前资产：${currentAssets.toFixed(2)} USDT`);
  console.log(`  - 初始资产：${allSnaps[0]?.totalAssets.toFixed(2)} USDT`);
  console.log(`  - 总投入本金：${totalPrincipal.toFixed(2)} USDT`);
  console.log(`  - 总净充值：${totalNetDeposit.toFixed(2)} USDT`);
  console.log(`  - 收益金额：${totalProfit.toFixed(2)} USDT`);
  console.log(`  - 收益率：累计=${cumRatePercent.toFixed(2)}% 月=${monthRate.toFixed(2)}% 年=${yearRate.toFixed(2)}%`);
  
  return { 
    profitAmount: +totalProfit.toFixed(2), 
    cumRate: +cumRatePercent.toFixed(2), 
    monthRate: +monthRate.toFixed(2), 
    yearRate: +yearRate.toFixed(2), 
    initAssets: allSnaps[0]?.totalAssets || currentAssets 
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
