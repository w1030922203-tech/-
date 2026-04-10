const AssetSnapshot = require('../models/AssetSnapshot');
const { RankingRecord, ApiConfig } = require('../models/index');
const User    = require('../models/User');
const ExchangeService = require('./exchangeService');
const CryptoUtil = require('../utils/crypto');
const dayjs = require('dayjs');

class SnapshotService {

  // 每小时为所有用户生成快照
  async takeAllHourlySnapshots() {
    const users = await User.find({ status: 'approved' });
    const hourKey = dayjs().format('YYYY-MM-DD-HH');
    console.log(`[Snapshot] 开始为 ${users.length} 个用户生成小时快照，时间: ${hourKey}`);
    for (const user of users) {
      try {
        const snap = await this.takeUserHourlySnapshot(user.openid);
        if (snap) console.log(`[Snapshot] ${user.nickname} 小时快照成功，资产: $${snap.totalAssets}`);
      } catch (e) {
        console.error(`[Snapshot] ${user.nickname} 失败:`, e.message);
      }
    }
  }

  // 为用户生成小时快照（强制更新或创建）
  async takeUserHourlySnapshot(userId) {
    const now = dayjs();
    const date = now.format('YYYY-MM-DD');
    const hour = now.hour();
    const hourKey = `${date}-${String(hour).padStart(2, '0')}`;

    const configs = await ApiConfig.find({ userId, isValid: true });
    if (!configs.length) return null;

    let totalAssets = 0;
    let totalUnrealizedProfit = 0;
    let totalRealizedPnl = 0;
    let hasFutures = false;
    const holdings  = [];

    for (const config of configs) {
      try {
        const apiKey     = CryptoUtil.decrypt(config.apiKey);
        const secretKey  = CryptoUtil.decrypt(config.secretKey);
        const passphrase = config.passphrase ? CryptoUtil.decrypt(config.passphrase) : '';
        const balances   = await ExchangeService.getBalances(config.exchange, apiKey, secretKey, passphrase);

        if (balances.totalUnrealizedProfit) {
          totalUnrealizedProfit += balances.totalUnrealizedProfit;
        }
        
        if (balances.totalRealizedPnl) {
          totalRealizedPnl += balances.totalRealizedPnl;
        }

        for (const b of balances) {
          if (b.valueUSDT > 0.01) {
            const holding = {
              symbol:   b.symbol,
              exchange: config.exchange,
              amount:   b.amount,
              price:    b.price,
              valueUSDT: b.valueUSDT,
              account:  b.account || 'spot'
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
      } catch (e) {
        console.error(`[Snapshot] ${config.exchange} API失败:`, e.message);
        // 不再因为网络问题设置 isValid: false
        if (e.message && (e.message.includes('Invalid API') || e.message.includes('Unauthorized') || e.message.includes('Invalid signature'))) {
          await ApiConfig.updateOne({ _id: config._id }, { isValid: false });
        }
      }
    }

    if (totalAssets === 0) return null;

    const firstSnap = await AssetSnapshot.findOne({ userId }).sort({ date: 1 }).lean();

    let netDeposit = 0;
    if (firstSnap) {
      let since;
      if (firstSnap.date === 'INITIAL' && firstSnap.createdAt) {
        since = new Date(firstSnap.createdAt).getTime();
      } else {
        since = new Date(firstSnap.date).getTime();
      }
      if (isNaN(since)) {
        const user = await User.findOne({ openid: userId });
        since = user ? new Date(user.createdAt).getTime() : 0;
      }
      for (const config of configs) {
        try {
          const apiKey = CryptoUtil.decrypt(config.apiKey);
          const secretKey = CryptoUtil.decrypt(config.secretKey);
          const passphrase = config.passphrase ? CryptoUtil.decrypt(config.passphrase) : '';
          netDeposit += await ExchangeService.getNetDeposit(config.exchange, apiKey, secretKey, passphrase, since);
        } catch (e) {
          console.error(`[Snapshot] 获取 ${config.exchange} 净充值失败:`, e.message);
        }
      }
    }

    const rates = await this._calculateRates(userId, date, totalAssets, netDeposit, totalUnrealizedProfit, totalRealizedPnl, holdings);
    
    // 使用 findOneAndUpdate 实现 upsert（更新或创建）
    const snapshot = await AssetSnapshot.findOneAndUpdate(
      { userId, date },
      {
        userId,
        date,
        totalAssets,
        holdings,
        netDeposit: rates.netDeposit, // 使用计算后的累计净充值
        unrealizedProfit: totalUnrealizedProfit, // 保存未实现盈亏
        realizedPnl: totalRealizedPnl, // 保存已实现盈亏
        totalCost: rates.totalCost,
        shares: rates.shares,
        nav: rates.nav,
        dailyRate: rates.dailyRate,
        cumRate: rates.cumRate,
        monthRate: rates.monthRate,
        yearRate: rates.yearRate,
        updatedAt: new Date()
      },
      { upsert: true, new: true }
    );

    await this._updateRankingRecord(userId, snapshot, rates, hasFutures);
    return snapshot;
  }

  // 保留旧方法用于兼容性
  async takeAllSnapshots() {
    return this.takeAllHourlySnapshots();
  }

  async takeUserSnapshot(userId, date) {
    return this.takeUserHourlySnapshot(userId);
  }

  async _calculateRates(userId, date, currentAssets, netDeposit = 0, unrealizedProfit = 0, realizedPnl = 0, holdings = []) {
    const d = dayjs(date);

    // 优先查找 INITIAL 快照作为初始快照
    let firstSnap = await AssetSnapshot.findOne({ userId, date: 'INITIAL' }).lean();
    if (!firstSnap) {
      // 如果没有 INITIAL 快照，再按日期排序查找
      firstSnap = await AssetSnapshot.findOne({ userId }).sort({ createdAt: 1 }).lean();
    }
    const prevSnap  = await AssetSnapshot.findOne({ userId, date: { $ne: 'INITIAL', $lt: date } }).sort({ date: -1 }).lean();

    if (!firstSnap) {
      console.log(`[Snapshot] 用户 ${userId} 第一次快照，初始资产=${currentAssets.toFixed(2)}, 已实现盈亏=${realizedPnl.toFixed(2)}`);
      return {
        totalCost: currentAssets,
        shares: currentAssets,
        nav: 1,
        dailyRate: 0,
        cumRate: 0,
        monthRate: 0,
        yearRate: 0,
        netDeposit: 0,
        realizedPnl: realizedPnl
      };
    }

    // 基金净值法：
    // 盈亏只改变净值，不改变份额
    // 充值/提现只改变份额，不改变净值
    // 需要外部传入净充值金额
    
    // 如果初始资产为0，使用当前资产作为初始资产（首次充值的情况）
    const initialAssets = firstSnap.totalAssets || currentAssets;
    let shares = prevSnap ? (prevSnap.shares || initialAssets) : initialAssets;
    // 如果份额为0，使用当前资产作为份额
    if (shares <= 0) {
      shares = currentAssets;
      console.log(`[Snapshot] 初始份额为0，使用当前资产作为份额: ${shares.toFixed(2)}`);
    }
    let nav = prevSnap ? (prevSnap.nav || 1) : 1;
    let totalNetDeposit = prevSnap ? (prevSnap.netDeposit || 0) : 0;
    
    // 计算净充值变化
    const netDepositChange = netDeposit - totalNetDeposit;
    
    // 计算资产变化
    const prevAssets = prevSnap ? prevSnap.totalAssets : initialAssets;
    const assetChange = currentAssets - prevAssets;
    
    // 计算盈亏变化（使用已实现盈亏来判断是否有真实盈亏）
    const prevRealizedPnl = prevSnap ? (prevSnap.realizedPnl || 0) : 0;
    const realizedPnlChange = realizedPnl - prevRealizedPnl;
    
    // 判断是否是第一次快照（没有前一天的快照）
    const isFirstSnapshot = !prevSnap || prevSnap.date === 'INITIAL';
    
    // 判断充值/提现
    let adjustedNetDepositChange = 0;
    
    const currentHoldingsPnl = (holdings || []).reduce((sum, h) => {
      if (h.account === 'futures' && h.side !== 'BALANCE' && h.side !== 'NONE') {
        return sum + (h.unrealizedProfit || 0);
      }
      return sum;
    }, 0);
    const prevHoldingsPnl = (prevSnap?.holdings || []).reduce((sum, h) => {
      if (h.account === 'futures' && h.side !== 'BALANCE' && h.side !== 'NONE') {
        return sum + (h.unrealizedProfit || 0);
      }
      return sum;
    }, 0);
    const holdingsPnlChange = currentHoldingsPnl - prevHoldingsPnl;
    
    if (Math.abs(netDeposit) < 0.01) {
      if (isFirstSnapshot) {
        if (assetChange > 0) {
          const depositFromHoldings = assetChange - currentHoldingsPnl;
          adjustedNetDepositChange = Math.max(0, depositFromHoldings);
          console.log(`[Snapshot] 首次快照，资产增加${assetChange.toFixed(2)}，持仓盈亏${currentHoldingsPnl.toFixed(2)}，推断充值${adjustedNetDepositChange.toFixed(2)}`);
        } else {
          adjustedNetDepositChange = 0;
          console.log(`[Snapshot] 首次快照，资产减少${Math.abs(assetChange).toFixed(2)}，视为亏损，不改变份额`);
        }
      } else {
        const impliedDeposit = assetChange - realizedPnlChange - holdingsPnlChange;
        if (impliedDeposit > 1) {
          adjustedNetDepositChange = impliedDeposit;
          console.log(`[Snapshot] 资产变化${assetChange.toFixed(2)}，已实现盈亏变化${realizedPnlChange.toFixed(2)}，持仓盈亏变化${holdingsPnlChange.toFixed(2)}，推断充值${impliedDeposit.toFixed(2)}`);
        } else {
          adjustedNetDepositChange = 0;
          console.log(`[Snapshot] 资产变化${assetChange.toFixed(2)}，已实现盈亏变化${realizedPnlChange.toFixed(2)}，持仓盈亏变化${holdingsPnlChange.toFixed(2)}，视为正常盈亏，不改变份额`);
        }
      }
    } else {
      if (netDepositChange > 0) {
        adjustedNetDepositChange = netDepositChange;
        console.log(`[Snapshot] API充值: ${netDepositChange.toFixed(2)}`);
      } else {
        adjustedNetDepositChange = 0;
        console.log(`[Snapshot] API提现或无变化: ${netDepositChange.toFixed(2)}，忽略不改变份额`);
      }
    }
    
    if (adjustedNetDepositChange > 0.01) {
      // 充值：增加份额
      const newShares = adjustedNetDepositChange / nav;
      shares = shares + newShares;
      totalNetDeposit = totalNetDeposit + adjustedNetDepositChange;
      console.log(`[Snapshot] 充值 ${adjustedNetDepositChange.toFixed(2)}，增加份额 ${newShares.toFixed(4)}`);
    }
    
    // 计算新净值（盈亏反映在净值变化上）
    nav = shares > 0 ? currentAssets / shares : 1;
    const cumRate = +(((nav - 1) / 1) * 100).toFixed(4);
    
    const prevCumRate = prevSnap ? (prevSnap.cumRate || 0) : 0;
    const dailyRate = cumRate - prevCumRate;
    
    // 计算月榜收益率（从本月开始时的资产计算）
    const monthStart = d.startOf('month').format('YYYY-MM-DD');
    let monthRate = cumRate;
    const monthStartSnap = await AssetSnapshot.findOne({ userId, date: monthStart }).lean();
    if (monthStartSnap && monthStartSnap.nav) {
      monthRate = +(((nav - monthStartSnap.nav) / monthStartSnap.nav) * 100).toFixed(4);
    }
    
    // 计算年榜收益率（从本年开始时的资产计算）
    const yearStart = d.startOf('year').format('YYYY-MM-DD');
    let yearRate = cumRate;
    const yearStartSnap = await AssetSnapshot.findOne({ userId, date: yearStart }).lean();
    if (yearStartSnap && yearStartSnap.nav) {
      yearRate = +(((nav - yearStartSnap.nav) / yearStartSnap.nav) * 100).toFixed(4);
    }
    
    console.log(`[Snapshot] 份额=${shares.toFixed(2)}, 净值=${nav.toFixed(4)}, 收益率=${cumRate.toFixed(2)}%, 月榜=${monthRate.toFixed(2)}%, 年榜=${yearRate.toFixed(2)}%, 净充值=${totalNetDeposit.toFixed(2)}, 已实现盈亏=${realizedPnl.toFixed(2)}`);
    
    return {
      totalCost: currentAssets,
      shares,
      nav,
      dailyRate,
      cumRate,
      monthRate,
      yearRate,
      netDeposit: totalNetDeposit,
      realizedPnl
    };
  }

  async _updateRankingRecord(userId, snapshot, rates, hasFutures) {
    const user = await User.findOne({ openid: userId });
    if (!user) return;

    const today      = snapshot.date;
    const d          = dayjs(today);
    const monthStart = d.startOf('month').format('YYYY-MM-DD');
    const yearStart  = d.startOf('year').format('YYYY-MM-DD');

    const [monthDays, yearDays, totalDays] = await Promise.all([
      AssetSnapshot.distinct('date', { userId, date: { $gte: monthStart, $lte: today }, date: { $ne: 'INITIAL' } }).then(dates => dates.filter(d => d !== 'INITIAL').length),
      AssetSnapshot.distinct('date', { userId, date: { $gte: yearStart,  $lte: today }, date: { $ne: 'INITIAL' } }).then(dates => dates.filter(d => d !== 'INITIAL').length),
      AssetSnapshot.distinct('date', { userId, date: { $ne: 'INITIAL' } }).then(dates => dates.filter(d => d !== 'INITIAL').length)
    ]);

    const firstSnap = await AssetSnapshot.findOne({ userId, date: 'INITIAL' }).lean();
    const initAssets = (firstSnap && firstSnap.totalAssets > 0) ? firstSnap.totalAssets : snapshot.totalAssets;
    const profitAmount = initAssets > 0 ? snapshot.totalAssets - initAssets - (snapshot.netDeposit || 0) : 0;

    // 获取本月开始时的资产作为月榜基准
    let monthBaseAssets = initAssets;
    const monthStartSnap = await AssetSnapshot.findOne({ userId, date: monthStart }).lean();
    if (monthStartSnap && monthStartSnap.totalAssets > 0) {
      monthBaseAssets = monthStartSnap.totalAssets;
    } else {
      // 如果本月1日没有快照，找本月最早的快照
      const firstMonthSnap = await AssetSnapshot.findOne({ 
        userId, 
        date: { $gte: monthStart, $ne: 'INITIAL' } 
      }).sort({ date: 1 }).lean();
      if (firstMonthSnap && firstMonthSnap.totalAssets > 0) {
        monthBaseAssets = firstMonthSnap.totalAssets;
      }
    }

    // 获取本年开始时的资产作为年榜基准
    let yearBaseAssets = initAssets;
    const yearStartSnap = await AssetSnapshot.findOne({ userId, date: yearStart }).lean();
    if (yearStartSnap && yearStartSnap.totalAssets > 0) {
      yearBaseAssets = yearStartSnap.totalAssets;
    }
    // 如果本年1月1日没有快照，说明是年中接入，使用INITIAL快照（第一次快照）的资产

    const existingRecord = await RankingRecord.findOne({ userId }).lean();
    const finalHasFutures = hasFutures || (existingRecord?.hasFutures === true);

    await RankingRecord.findOneAndUpdate(
      { userId },
      {
        userId,
        nickname:    user.nickname,
        avatar:      user.avatar,
        exchange:    user.exchange,
        hasFutures:  finalHasFutures,
        monthRate:   rates.monthRate,
        monthDays,
        monthBaseAssets,
        yearRate:    rates.yearRate,
        yearDays,
        yearBaseAssets,
        totalRate:   rates.cumRate,
        totalDays,
        totalBaseAssets: initAssets,
        totalAssets: snapshot.totalAssets,
        profitAmount: +profitAmount.toFixed(2),
        updatedAt:   new Date()
      },
      { upsert: true, new: true }
    );
  }
}

module.exports = new SnapshotService();
