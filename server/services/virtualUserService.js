const mongoose = require('mongoose');
const User = require('../models/User');
const AssetSnapshot = require('../models/AssetSnapshot');
const { RankingRecord } = require('../models/index');
const { 
  TrendFollowingBot, 
  MeanReversionBot, 
  MomentumBot, 
  BreakoutBot,
  ScalpingBot,
  SwingTradingBot 
} = require('./advancedQuantStrategy');
const dayjs = require('dayjs');

const VIRTUAL_USERS = [
  {
    openid: 'virtual_baige',
    nickname: '白歌',
    avatar: 'https://hhghg.exiaztv.cn/avatars/avatar1.png',
    exchange: 'binance',
    strategy: 'TrendFollowingBot',
    initialCapital: 500,
    style: '趋势跟踪型，擅长捕捉中长期趋势，使用多时间框架分析'
  },
  {
    openid: 'virtual_wuxuan',
    nickname: '无玄',
    avatar: 'https://hhghg.exiaztv.cn/avatars/avatar2.png',
    exchange: 'okx',
    strategy: 'MeanReversionBot',
    initialCapital: 300,
    style: '均值回归型，擅长超买超卖反转交易，使用布林带和RSI'
  },
  {
    openid: 'virtual_chengfeng',
    nickname: '乘风',
    avatar: 'https://hhghg.exiaztv.cn/avatars/avatar3.png',
    exchange: 'binance',
    strategy: 'MomentumBot',
    initialCapital: 800,
    style: '动量交易型，追踪强势品种，配合成交量确认'
  },
  {
    openid: 'virtual_aze',
    nickname: '阿泽',
    avatar: '',
    exchange: 'okx',
    strategy: 'BreakoutBot',
    initialCapital: 600,
    style: '突破交易型，捕捉关键位置突破，使用波动率过滤'
  },
  {
    openid: 'virtual_fangshouyibo',
    nickname: '放手一搏',
    avatar: '',
    exchange: 'huobi',
    strategy: 'ScalpingBot',
    initialCapital: 200,
    style: '短线剥头皮，高频交易，快速止盈止损'
  },
  {
    openid: 'virtual_linzhe',
    nickname: '林哲',
    avatar: '',
    exchange: 'gate',
    strategy: 'SwingTradingBot',
    initialCapital: 400,
    style: '波段交易型，捕捉中期波动，持仓时间1-3天'
  }
];

const StrategyMap = {
  TrendFollowingBot,
  MeanReversionBot,
  MomentumBot,
  BreakoutBot,
  ScalpingBot,
  SwingTradingBot
};

class VirtualUserService {
  constructor() {
    this.strategies = new Map();
    this.initialized = false;
  }

  async init() {
    if (this.initialized) return;
    
    console.log('[VirtualUser] 初始化虚拟用户...');
    
    for (const userConfig of VIRTUAL_USERS) {
      let user = await User.findOne({ openid: userConfig.openid });
      
      if (!user) {
        user = await User.create({
          openid: userConfig.openid,
          nickname: userConfig.nickname,
          avatar: userConfig.avatar,
          uid: `VIRTUAL_${userConfig.openid.split('_')[1].toUpperCase()}`,
          exchange: userConfig.exchange,
          status: 'approved',
          approvedAt: new Date()
        });
        console.log(`[VirtualUser] 创建虚拟用户: ${userConfig.nickname}`);
      } else {
        const updateFields = {};
        if (userConfig.nickname && user.nickname !== userConfig.nickname) {
          updateFields.nickname = userConfig.nickname;
        }
        if (userConfig.avatar && user.avatar !== userConfig.avatar) {
          updateFields.avatar = userConfig.avatar;
        }
        if (userConfig.exchange && user.exchange !== userConfig.exchange) {
          updateFields.exchange = userConfig.exchange;
        }
        if (Object.keys(updateFields).length > 0) {
          user = await User.findOneAndUpdate(
            { openid: userConfig.openid },
            { $set: updateFields },
            { new: true }
          );
          console.log(`[VirtualUser] 更新虚拟用户: ${userConfig.nickname}, 更新字段: ${Object.keys(updateFields).join(', ')}`);
        }
      }

      const existingInitialSnap = await AssetSnapshot.findOne({ 
        userId: userConfig.openid, 
        date: 'INITIAL' 
      });
      
      const actualInitialCapital = existingInitialSnap 
        ? existingInitialSnap.totalAssets 
        : userConfig.initialCapital;

      const StrategyClass = StrategyMap[userConfig.strategy];
      if (StrategyClass) {
        const strategy = new StrategyClass(userConfig.nickname, actualInitialCapital);
        
        const latestSnap = await AssetSnapshot.findOne({ 
          userId: userConfig.openid, 
          date: { $ne: 'INITIAL' }
        }).sort({ date: -1, createdAt: -1 }).lean();
        
        console.log(`[VirtualUser] ${userConfig.nickname} 最新快照:`, latestSnap ? `date=${latestSnap.date}, holdings=${latestSnap.holdings?.length || 0}, virtualPositions=${latestSnap.virtualPositions?.length || 0}` : '无');
        
        if (latestSnap) {
          if (latestSnap.virtualPositions && latestSnap.virtualPositions.length > 0) {
            for (const pos of latestSnap.virtualPositions) {
              strategy.positions.set(pos.symbol, pos);
            }
            if (latestSnap.virtualCapital !== undefined) {
              strategy.capital = latestSnap.virtualCapital;
            }
            if (latestSnap.virtualTotalFees !== undefined) {
              strategy.totalFees = latestSnap.virtualTotalFees;
            }
            console.log(`[VirtualUser] 恢复持仓: ${userConfig.nickname}, 持仓数=${latestSnap.virtualPositions.length}, 资金=${strategy.capital.toFixed(2)}`);
          } else if (latestSnap.holdings && latestSnap.holdings.length > 0) {
            for (const h of latestSnap.holdings) {
              const symbol = h.symbol + 'USDT';
              strategy.positions.set(symbol, {
                symbol,
                side: h.side,
                entryPrice: h.entryPrice,
                markPrice: h.markPrice || h.price || h.entryPrice,
                size: h.amount,
                leverage: parseFloat(h.leverage) || 10,
                margin: h.margin,
                stopLoss: h.liquidationPrice,
                takeProfit: h.entryPrice * (h.side === 'LONG' ? 1.1 : 0.9),
                liquidationPrice: h.liquidationPrice,
                openTime: Date.now(),
                signalStrength: 0.5,
                unrealizedProfit: h.unrealizedProfit || 0,
                openFee: 0,
                accumulatedFundingFee: 0,
                lastFundingSettle: Date.now()
              });
            }
            strategy.capital = latestSnap.totalAssets - latestSnap.unrealizedProfit;
            console.log(`[VirtualUser] 从holdings恢复持仓: ${userConfig.nickname}, 持仓数=${latestSnap.holdings.length}, 资金=${strategy.capital.toFixed(2)}`);
          } else {
            const rankingRecord = await RankingRecord.findOne({ userId: userConfig.openid }).lean();
            if (rankingRecord && rankingRecord.totalAssets) {
              strategy.capital = rankingRecord.totalAssets;
              console.log(`[VirtualUser] 从ranking record恢复资金: ${userConfig.nickname}, 资金=${strategy.capital.toFixed(2)}`);
            }
          }
        } else {
          const rankingRecord = await RankingRecord.findOne({ userId: userConfig.openid }).lean();
          if (rankingRecord && rankingRecord.totalAssets) {
            strategy.capital = rankingRecord.totalAssets;
            console.log(`[VirtualUser] 从ranking record恢复资金: ${userConfig.nickname}, 资金=${strategy.capital.toFixed(2)}`);
          }
        }
        
        this.strategies.set(userConfig.openid, {
          user,
          strategy,
          config: { ...userConfig, initialCapital: actualInitialCapital }
        });
        console.log(`[VirtualUser] 初始化策略: ${userConfig.nickname} -> ${userConfig.strategy}, 初始资金=${actualInitialCapital}`);
      }
    }

    await this.createInitialSnapshots();
    await this.updateAllRankingRecords();
    this.initialized = true;
    console.log('[VirtualUser] 初始化完成');
  }

  async updateAllRankingRecords() {
    for (const [openid, data] of this.strategies) {
      try {
        const existingRecord = await RankingRecord.findOne({ userId: openid }).lean();
        const updateFields = {};
        if (data.config.nickname && existingRecord?.nickname !== data.config.nickname) {
          updateFields.nickname = data.config.nickname;
        }
        if (data.config.avatar !== undefined && existingRecord?.avatar !== data.config.avatar) {
          updateFields.avatar = data.config.avatar || '';
        }
        if (Object.keys(updateFields).length > 0) {
          await RankingRecord.findOneAndUpdate(
            { userId: openid },
            { $set: updateFields },
            { upsert: true }
          );
          console.log(`[VirtualUser] 更新排行榜记录: ${data.config.nickname}, 更新字段: ${Object.keys(updateFields).join(', ')}`);
        }
      } catch (e) {
        console.error(`[VirtualUser] 更新排行榜记录失败 ${openid}:`, e.message);
      }
    }
  }

  async createInitialSnapshots() {
    const today = dayjs().format('YYYY-MM-DD');
    
    for (const [openid, data] of this.strategies) {
      const existingSnapshot = await AssetSnapshot.findOne({ 
        userId: openid, 
        date: 'INITIAL' 
      });
      
      if (!existingSnapshot) {
        await AssetSnapshot.create({
          userId: openid,
          date: 'INITIAL',
          totalAssets: data.config.initialCapital,
          holdings: [],
          netDeposit: 0,
          dailyRate: 0,
          cumRate: 0,
          monthRate: 0,
          yearRate: 0
        });
        console.log(`[VirtualUser] 创建初始快照: ${data.config.nickname}`);
      }
    }
  }

  async executeAllStrategies() {
    if (!this.initialized) {
      await this.init();
    }

    console.log('[VirtualUser] 开始执行量化策略...');
    const results = [];

    for (const [openid, data] of this.strategies) {
      try {
        console.log(`[VirtualUser] 执行 ${data.config.nickname} 的策略...`);
        const stats = await data.strategy.execute();
        
        results.push({
          openid,
          nickname: data.config.nickname,
          strategy: data.config.strategy,
          ...stats
        });

        console.log(`[VirtualUser] ${data.config.nickname}: 资产=${stats.totalAssets.toFixed(2)}, 收益率=${stats.totalReturn.toFixed(2)}%, 持仓=${stats.positionCount}`);
      } catch (e) {
        console.error(`[VirtualUser] ${data.config.nickname} 策略执行失败:`, e.message);
      }
    }

    return results;
  }

  async saveSnapshot(userId) {
    const data = this.strategies.get(userId);
    if (!data) return null;

    const existingRecord = await RankingRecord.findOne({ userId }).lean();
    if (existingRecord && existingRecord.manualOverride) {
      console.log(`[VirtualUser] ${data.config.nickname} 数据已手动设置，跳过快照保存`);
      return null;
    }

    const stats = data.strategy.getStats();
    const today = dayjs().format('YYYY-MM-DD');
    const hour = dayjs().hour();
    const hourKey = `${today}-${String(hour).padStart(2, '0')}`;

    const initialSnap = await AssetSnapshot.findOne({ userId, date: 'INITIAL' }).lean();
    const initialAssets = initialSnap?.totalAssets || data.config.initialCapital;
    const cumRate = ((stats.totalAssets - initialAssets) / initialAssets) * 100;

    const virtualPositions = [];
    for (const [symbol, pos] of data.strategy.positions) {
      virtualPositions.push(pos);
    }

    const snapshot = await AssetSnapshot.findOneAndUpdate(
      { userId, date: today },
      {
        userId,
        date: today,
        totalAssets: stats.totalAssets,
        holdings: stats.positions,
        netDeposit: 0,
        unrealizedProfit: stats.positions.reduce((sum, p) => sum + p.unrealizedProfit, 0),
        totalCost: stats.totalAssets,
        shares: initialAssets,
        nav: stats.totalAssets / initialAssets,
        dailyRate: cumRate - (await this.getPreviousCumRate(userId)),
        cumRate,
        monthRate: cumRate,
        yearRate: cumRate,
        virtualPositions,
        virtualCapital: data.strategy.capital,
        virtualTotalFees: data.strategy.totalFees,
        updatedAt: new Date()
      },
      { upsert: true, new: true }
    );

    await this.updateRankingRecord(userId, snapshot, stats);

    return snapshot;
  }

  async getPreviousCumRate(userId) {
    const today = dayjs().format('YYYY-MM-DD');
    const prevSnap = await AssetSnapshot.findOne({ 
      userId, 
      date: { $ne: today, $ne: 'INITIAL' } 
    }).sort({ date: -1 }).lean();
    
    return prevSnap ? prevSnap.cumRate || 0 : 0;
  }

  async updateRankingRecord(userId, snapshot, stats) {
    const data = this.strategies.get(userId);
    if (!data) return;

    const user = data.user;
    const today = snapshot.date;
    const d = dayjs(today);
    const monthStart = d.startOf('month').format('YYYY-MM-DD');
    const yearStart = d.startOf('year').format('YYYY-MM-DD');

    const [monthDays, yearDays, totalDays] = await Promise.all([
      AssetSnapshot.distinct('date', { userId, date: { $gte: monthStart, $lte: today, $ne: 'INITIAL' } }),
      AssetSnapshot.distinct('date', { userId, date: { $gte: yearStart, $lte: today, $ne: 'INITIAL' } }),
      AssetSnapshot.distinct('date', { userId, date: { $ne: 'INITIAL' } })
    ]);

    const firstSnap = await AssetSnapshot.findOne({ userId, date: 'INITIAL' }).lean();
    const initAssets = firstSnap?.totalAssets || data.config.initialCapital;
    const profitAmount = initAssets > 0 ? snapshot.totalAssets - initAssets : 0;

    const monthStartSnap = await AssetSnapshot.findOne({ 
      userId, 
      date: { $gte: monthStart, $lte: today, $ne: 'INITIAL' } 
    }).sort({ date: 1 }).lean();
    const yearStartSnap = await AssetSnapshot.findOne({ 
      userId, 
      date: { $gte: yearStart, $lte: today, $ne: 'INITIAL' } 
    }).sort({ date: 1 }).lean();

    const initialSnap = await AssetSnapshot.findOne({ userId, date: 'INITIAL' }).lean();
    const initialDate = initialSnap?.createdAt || initialSnap?.updatedAt;
    const initialDayjs = initialDate ? dayjs(initialDate) : null;
    const isCreatedThisMonth = initialDayjs && initialDayjs.isAfter(dayjs(monthStart).subtract(1, 'day').endOf('day'));
    const isCreatedThisYear = initialDayjs && initialDayjs.isAfter(dayjs(yearStart).subtract(1, 'day').endOf('day'));

    let monthBaseAssets, yearBaseAssets;
    
    if (isCreatedThisMonth) {
      monthBaseAssets = initAssets;
    } else if (monthStartSnap) {
      monthBaseAssets = monthStartSnap.totalAssets;
    } else {
      const lastMonthSnap = await AssetSnapshot.findOne({ 
        userId, 
        date: { $lt: monthStart, $ne: 'INITIAL' } 
      }).sort({ date: -1 }).lean();
      monthBaseAssets = lastMonthSnap ? lastMonthSnap.totalAssets : initAssets;
    }
    
    if (isCreatedThisYear) {
      yearBaseAssets = initAssets;
    } else if (yearStartSnap) {
      yearBaseAssets = yearStartSnap.totalAssets;
    } else {
      const lastYearSnap = await AssetSnapshot.findOne({ 
        userId, 
        date: { $lt: yearStart, $ne: 'INITIAL' } 
      }).sort({ date: -1 }).lean();
      yearBaseAssets = lastYearSnap ? lastYearSnap.totalAssets : initAssets;
    }

    const monthRate = monthBaseAssets > 0 ? ((snapshot.totalAssets - monthBaseAssets) / monthBaseAssets) * 100 : 0;
    const yearRate = yearBaseAssets > 0 ? ((snapshot.totalAssets - yearBaseAssets) / yearBaseAssets) * 100 : 0;
    const totalRate = initAssets > 0 ? ((snapshot.totalAssets - initAssets) / initAssets) * 100 : 0;

    const hasFutures = stats.positions.length > 0;

    const existingRecord = await RankingRecord.findOne({ userId }).lean();
    const finalHasFutures = hasFutures || (existingRecord?.hasFutures === true);
    
    if (existingRecord && existingRecord.manualOverride) {
      console.log(`[VirtualUser] ${user.nickname} 数据已手动设置，跳过自动更新`);
      return;
    }

    await RankingRecord.findOneAndUpdate(
      { userId },
      {
        userId,
        nickname: user.nickname,
        avatar: user.avatar,
        exchange: user.exchange,
        hasFutures: finalHasFutures,
        monthRate,
        monthDays: monthDays.length,
        monthBaseAssets,
        yearRate,
        yearDays: yearDays.length,
        yearBaseAssets,
        totalRate,
        totalDays: totalDays.length,
        totalBaseAssets: initAssets,
        totalAssets: snapshot.totalAssets,
        profitAmount: +profitAmount.toFixed(2),
        updatedAt: new Date()
      },
      { upsert: true, new: true }
    );

    console.log(`[VirtualUser] 更新排行榜: ${user.nickname}, 月率=${monthRate.toFixed(2)}%, 年率=${yearRate.toFixed(2)}%, 总率=${totalRate.toFixed(2)}%`);
  }

  async saveAllSnapshots() {
    console.log('[VirtualUser] 保存所有快照...');
    
    for (const openid of this.strategies.keys()) {
      try {
        await this.saveSnapshot(openid);
      } catch (e) {
        console.error(`[VirtualUser] 保存快照失败 ${openid}:`, e.message);
      }
    }
  }

  async getVirtualUserAssets(userId) {
    if (userId.startsWith('trader_')) {
      return await this.getTraderUserAssets(userId);
    }
    
    const data = this.strategies.get(userId);
    if (!data) return null;

    const stats = data.strategy.getStats();
    return {
      totalAssets: stats.totalAssets,
      todayPnL: stats.totalPnL,
      totalPnL: stats.totalPnL,
      holdings: stats.positions,
      stats: {
        winRate: stats.winRate,
        totalTrades: stats.totalTrades,
        maxDrawdown: stats.maxDrawdown
      }
    };
  }

  async getVirtualUserHoldings(userId) {
    if (userId.startsWith('trader_')) {
      const assets = await this.getTraderUserAssets(userId);
      return assets?.holdings || [];
    }
    
    const data = this.strategies.get(userId);
    if (!data) return [];

    const stats = data.strategy.getStats();
    return stats.positions;
  }

  async getStrategyInfo(userId) {
    if (userId.startsWith('trader_')) {
      const Trader = require('../models/Trader');
      const trader = await Trader.findOne({ virtualUserId: userId });
      if (!trader) return null;
      
      let avatar = trader.avatar || '';
      if (avatar && !avatar.startsWith('http')) {
        avatar = `https://hhghg.exiaztv.cn${avatar}`;
      }
      
      return {
        nickname: trader.nickname,
        avatar,
        strategy: trader.exchange.toUpperCase() + ' Trader',
        style: `来自 ${trader.exchange.toUpperCase()} 的交易员`,
        initialCapital: trader.initialAssets
      };
    }
    
    const data = this.strategies.get(userId);
    if (!data) return null;

    return {
      nickname: data.config.nickname,
      avatar: data.config.avatar || '',
      strategy: data.config.strategy,
      style: data.config.style,
      initialCapital: data.config.initialCapital
    };
  }

  getAllVirtualUsers() {
    return VIRTUAL_USERS.map(u => ({
      openid: u.openid,
      nickname: u.nickname,
      avatar: u.avatar,
      strategy: u.strategy,
      style: u.style
    }));
  }

  isVirtualUser(userId) {
    return this.strategies.has(userId) || userId.startsWith('trader_');
  }

  async getTraderUserAssets(userId) {
    const Trader = require('../models/Trader');
    const AssetSnapshot = require('../models/AssetSnapshot');
    const dayjs = require('dayjs');
    
    const trader = await Trader.findOne({ virtualUserId: userId });
    if (!trader) return null;
    
    const today = dayjs().format('YYYY-MM-DD');
    const snapshot = await AssetSnapshot.findOne({ userId, date: today }).lean();
    
    return {
      totalAssets: trader.totalAssets || 0,
      todayPnL: snapshot?.unrealizedProfit || 0,
      totalPnL: trader.totalAssets - trader.initialAssets,
      holdings: snapshot?.holdings || [],
      stats: {
        winRate: trader.winRate || 0,
        totalTrades: trader.totalTrades || 0,
        maxDrawdown: 0
      }
    };
  }
}

module.exports = new VirtualUserService();
