const mongoose = require('mongoose');
const Trader = require('../models/Trader');
const User = require('../models/User');
const AssetSnapshot = require('../models/AssetSnapshot');
const { RankingRecord } = require('../models/index');
const dayjs = require('dayjs');

class TraderSyncService {
  constructor() {
    this.initialized = false;
  }

  async init() {
    if (this.initialized) return;
    console.log('[TraderSync] 初始化交易员同步服务...');
    this.initialized = true;
  }

  async addTrader(data) {
    const { traderId, nickname, exchange, avatar, sourceUrl, initialAssets } = data;
    
    const existing = await Trader.findOne({ traderId });
    if (existing) {
      throw new Error('交易员已存在');
    }
    
    const trader = await Trader.create({
      traderId,
      nickname,
      exchange,
      avatar: avatar || '',
      sourceUrl: sourceUrl || '',
      sourceType: 'manual',
      initialAssets: initialAssets || 1000,
      totalAssets: initialAssets || 1000,
      status: 'active'
    });
    
    const virtualUser = await this.createVirtualUser(trader);
    
    await Trader.updateOne(
      { traderId },
      { virtualUserId: virtualUser.openid }
    );
    
    console.log(`[TraderSync] 添加交易员成功: ${nickname} (${traderId})`);
    return trader;
  }

  async createVirtualUser(trader) {
    const openid = `trader_${trader.traderId}`;
    
    let user = await User.findOne({ openid });
    
    if (!user) {
      user = await User.create({
        openid,
        nickname: trader.nickname,
        avatar: trader.avatar || '',
        uid: `TRADER_${trader.traderId.toUpperCase()}`,
        exchange: trader.exchange,
        status: 'approved',
        approvedAt: new Date()
      });
      console.log(`[TraderSync] 创建虚拟用户: ${trader.nickname}`);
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

  async updateTraderPositions(traderId, positions, stats = {}) {
    const trader = await Trader.findOne({ traderId });
    if (!trader) {
      throw new Error('交易员不存在');
    }
    
    const formattedPositions = positions.map(pos => ({
      symbol: pos.symbol,
      side: pos.side,
      entryPrice: pos.entryPrice,
      markPrice: pos.markPrice || pos.entryPrice,
      amount: pos.amount,
      leverage: pos.leverage || 1,
      unrealizedProfit: pos.unrealizedProfit || 0,
      roe: pos.roe || 0,
      openTime: pos.openTime ? new Date(pos.openTime) : new Date(),
      updatedAt: new Date()
    }));
    
    const totalUnrealizedProfit = formattedPositions.reduce((sum, p) => sum + (p.unrealizedProfit || 0), 0);
    
    let initialAssets = trader.initialAssets;
    let isNewTrader = false;
    
    const initialSnap = await AssetSnapshot.findOne({ userId: trader.virtualUserId, date: 'INITIAL' }).lean();
    const needUpdateInitial = !initialSnap;
    
    const aum = trader.aum || stats.aum || 0;
    const marginBalance = stats.marginBalance || 0;
    const pnl = stats.pnl || trader.pnl || 0;
    const roi = stats.roi || trader.roi || 0;
    
    if (needUpdateInitial) {
      if (marginBalance > 0) {
        initialAssets = marginBalance;
      } else if (aum > 0) {
        initialAssets = aum;
      } else if (formattedPositions.length > 0) {
        const marginTotal = formattedPositions.reduce((sum, p) => {
          return sum + (p.amount * p.entryPrice / p.leverage);
        }, 0);
        initialAssets = marginTotal + totalUnrealizedProfit;
      } else if (trader.totalAssets > 0) {
        initialAssets = trader.totalAssets;
      } else {
        initialAssets = 10000;
      }
      if (initialAssets <= 0) initialAssets = 10000;
      isNewTrader = true;
      console.log(`[TraderSync] ${trader.nickname} 初始资产设置: ${initialAssets.toFixed(2)} (marginBalance=${marginBalance.toFixed(2)}, aum=${aum.toFixed(2)})`);
    }
    
    let totalAssets;
    if (marginBalance > 0) {
      totalAssets = marginBalance;
    } else if (aum > 0) {
      totalAssets = aum;
    } else if (formattedPositions.length > 0) {
      const marginTotal = formattedPositions.reduce((sum, p) => {
        return sum + (p.amount * p.entryPrice / p.leverage);
      }, 0);
      totalAssets = marginTotal + totalUnrealizedProfit;
    } else {
      totalAssets = trader.totalAssets || initialAssets;
    }
    if (totalAssets <= 0) totalAssets = initialAssets;
    
    const updateData = {
      positions: formattedPositions,
      totalAssets,
      aum,
      marginBalance,
      roi: stats.roi || trader.roi,
      winRate: stats.winRate || trader.winRate,
      totalTrades: stats.totalTrades || trader.totalTrades,
      pnl: stats.pnl || trader.pnl,
      lastSyncAt: new Date(),
      syncError: '',
      status: 'active',
      updatedAt: new Date()
    };
    
    if (isNewTrader) {
      updateData.initialAssets = initialAssets;
    }
    
    await Trader.updateOne(
      { traderId },
      { $set: updateData }
    );
    
    if (isNewTrader && trader.virtualUserId) {
      await AssetSnapshot.updateOne(
        { userId: trader.virtualUserId, date: 'INITIAL' },
        { $set: { totalAssets: totalAssets, shares: totalAssets, nav: 1 } }
      );
      console.log(`[TraderSync] 更新INITIAL快照(用当前资产): ${totalAssets.toFixed(2)}`);
    }
    
    await this.syncToVirtualUser(traderId);
    
    console.log(`[TraderSync] 更新交易员持仓: ${trader.nickname}, 持仓数=${formattedPositions.length}, 总资产=${totalAssets.toFixed(2)}`);
    
    return { positions: formattedPositions, totalAssets };
  }

  async syncToVirtualUser(traderId) {
    const trader = await Trader.findOne({ traderId });
    if (!trader) return;
    
    if (!trader.virtualUserId) {
      const virtualUser = await this.createVirtualUser(trader);
      trader.virtualUserId = virtualUser.openid;
      await Trader.updateOne({ traderId: trader.traderId }, { virtualUserId: virtualUser.openid });
      console.log(`[TraderSync] 为 ${trader.nickname} 创建虚拟用户: ${virtualUser.openid}`);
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
      console.log(`[TraderSync] ${trader.nickname} 重建INITIAL快照: ${initialAssets.toFixed(2)}`);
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
    
    console.log(`[TraderSync] 同步虚拟用户数据: ${trader.nickname}, 累计收益率=${cumRate.toFixed(2)}%, 月收益率=${monthRate.toFixed(2)}%, 年收益率=${yearRate.toFixed(2)}%, 初始资产=${initialAssets.toFixed(2)}, 当前资产=${trader.totalAssets.toFixed(2)}`);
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
    let monthBaseAssets = initialAssets;
    if (monthStartSnap && monthStartSnap.totalAssets > 0) {
      monthRate = ((trader.totalAssets - monthStartSnap.totalAssets) / monthStartSnap.totalAssets) * 100;
      monthBaseAssets = monthStartSnap.totalAssets;
    } else {
      monthRate = totalRate;
    }
    
    const yearStartSnap = await AssetSnapshot.findOne({ userId: openid, date: yearStart }).lean();
    let yearRate;
    let yearBaseAssets = initialAssets;
    if (yearStartSnap && yearStartSnap.totalAssets > 0) {
      yearRate = ((trader.totalAssets - yearStartSnap.totalAssets) / yearStartSnap.totalAssets) * 100;
      yearBaseAssets = yearStartSnap.totalAssets;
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
        monthBaseAssets,
        yearRate,
        yearDays: yearDays.length,
        yearBaseAssets,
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

  async getAllTraders() {
    return Trader.find({ status: { $ne: 'deleted' } }).sort({ createdAt: -1 }).lean();
  }

  async getTrader(traderId) {
    return Trader.findOne({ traderId }).lean();
  }

  async deleteTrader(traderId) {
    const trader = await Trader.findOne({ traderId });
    if (!trader) return;
    
    if (trader.virtualUserId) {
      await User.deleteOne({ openid: trader.virtualUserId });
      await AssetSnapshot.deleteMany({ userId: trader.virtualUserId });
      await RankingRecord.deleteOne({ userId: trader.virtualUserId });
    }
    
    await Trader.updateOne({ traderId }, { status: 'deleted' });
    console.log(`[TraderSync] 删除交易员: ${trader.nickname}`);
  }

  async toggleSync(traderId, enabled) {
    await Trader.updateOne(
      { traderId },
      { syncEnabled: enabled }
    );
  }
}

module.exports = new TraderSyncService();
