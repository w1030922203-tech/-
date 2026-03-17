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
    const holdings  = [];

    for (const config of configs) {
      try {
        const apiKey     = CryptoUtil.decrypt(config.apiKey);
        const secretKey  = CryptoUtil.decrypt(config.secretKey);
        const passphrase = config.passphrase ? CryptoUtil.decrypt(config.passphrase) : '';
        const balances   = await ExchangeService.getBalances(config.exchange, apiKey, secretKey, passphrase);

        for (const b of balances) {
          if (b.valueUSDT > 0.01) {
            // 保存完整的持仓数据，包括合约特有字段
            const holding = {
              symbol:   b.symbol,
              exchange: config.exchange,
              amount:   b.amount,
              price:    b.price,
              value:    b.valueUSDT,
              account:  b.account || 'spot'
            };
            // 合约特有字段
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
            // 统计总资产：现货/理财直接加，合约只加 BALANCE/NONE 条目
            if (b.account !== 'futures' || b.side === 'BALANCE' || b.side === 'NONE') {
              totalAssets += b.valueUSDT;
            }
          }
        }
      } catch (e) {
        console.error(`[Snapshot] ${config.exchange} API失败:`, e.message);
        await ApiConfig.updateOne({ _id: config._id }, { isValid: false });
      }
    }

    if (totalAssets === 0) return null;

    const rates = await this._calculateRates(userId, date, totalAssets);
    
    // 使用 findOneAndUpdate 实现 upsert（更新或创建）
    const snapshot = await AssetSnapshot.findOneAndUpdate(
      { userId, date },
      {
        userId,
        date,
        totalAssets,
        holdings,
        totalCost: rates.totalCost,
        dailyRate: rates.dailyRate,
        cumRate: rates.cumRate,
        monthRate: rates.monthRate,
        yearRate: rates.yearRate,
        updatedAt: new Date()
      },
      { upsert: true, new: true }
    );

    await this._updateRankingRecord(userId, snapshot, rates);
    return snapshot;
  }

  // 保留旧方法用于兼容性
  async takeAllSnapshots() {
    return this.takeAllHourlySnapshots();
  }

  async takeUserSnapshot(userId, date) {
    return this.takeUserHourlySnapshot(userId);
  }

  async _calculateRates(userId, date, currentAssets) {
    const d = dayjs(date);
    const monthStart = d.startOf('month').format('YYYY-MM-DD');
    const yearStart  = d.startOf('year').format('YYYY-MM-DD');

    // 各维度基准快照（取当期第一个快照）
    // 累计收益率：用历史第一条快照作为基准，如果没有则使用当前资产
    // 注意：使用 $lte 允许查询到当天的快照（用于同一天内多次更新）
    const firstSnap = await AssetSnapshot.findOne({ userId, date: { $lte: date } }).sort({ date: 1 }).lean();
    const monthBase = await AssetSnapshot.findOne({ userId, date: { $gte: monthStart, $lte: date } }).sort({ date: 1 }).lean();
    const yearBase  = await AssetSnapshot.findOne({ userId, date: { $gte: yearStart,  $lte: date } }).sort({ date: 1 }).lean();
    const prevSnap  = await AssetSnapshot.findOne({ userId, date: d.subtract(1, 'day').format('YYYY-MM-DD') }).lean();

    // 获取净充值金额（从第一次快照到现在）
    const ApiConfig = require('../models/ApiConfig');
    const ExchangeService = require('./exchangeService');
    const configs = await ApiConfig.find({ userId, isValid: true });
    let totalNetDeposit = 0;
    
    for (const config of configs) {
      try {
        const CryptoUtil = require('../utils/crypto');
        const apiKey = CryptoUtil.decrypt(config.apiKey);
        const secretKey = CryptoUtil.decrypt(config.secretKey);
        const passphrase = config.passphrase ? CryptoUtil.decrypt(config.passphrase) : '';
        
        const since = firstSnap ? new Date(firstSnap.date).getTime() : 0;
        const netDeposit = await ExchangeService.getNetDeposit(
          config.exchange, apiKey, secretKey, passphrase, since
        );
        totalNetDeposit += netDeposit;
      } catch (e) {
        console.error(`[Snapshot] 获取 ${config.exchange} 净充值失败:`, e.message);
      }
    }

    // 如果没有历史快照，使用当前资产作为初始基准（收益率为 0，但立即开始跟踪）
    const initAssets = firstSnap?.totalAssets || currentAssets;

    // 收益率计算（考虑充值）：
    // 收益金额 = 当前资产 - 初始资产 - 净充值
    // 收益率 = 收益金额 / 初始资产
    const profitAmount = currentAssets - initAssets - totalNetDeposit;
    const cumRate = initAssets > 0 ? +((profitAmount / initAssets) * 100).toFixed(4) : 0;
    
    // 月和年收益率使用相同逻辑
    const monthInit = monthBase?.totalAssets || initAssets;
    const yearInit = yearBase?.totalAssets || initAssets;
    const monthProfit = currentAssets - monthInit - totalNetDeposit;
    const yearProfit = currentAssets - yearInit - totalNetDeposit;
    const monthRate = monthInit > 0 ? +((monthProfit / monthInit) * 100).toFixed(4) : 0;
    const yearRate = yearInit > 0 ? +((yearProfit / yearInit) * 100).toFixed(4) : 0;
    
    const dailyRate = prevSnap ? +(((currentAssets - prevSnap.totalAssets) / prevSnap.totalAssets) * 100).toFixed(4) : 0;

    return {
      totalCost: initAssets,
      dailyRate,
      cumRate,
      monthRate,
      yearRate
    };
  }

  async _updateRankingRecord(userId, snapshot, rates) {
    const user = await User.findOne({ openid: userId });
    if (!user) return;

    const today      = snapshot.date;
    const d          = dayjs(today);
    const monthStart = d.startOf('month').format('YYYY-MM-DD');
    const yearStart  = d.startOf('year').format('YYYY-MM-DD');

    const [monthDays, yearDays, totalDays] = await Promise.all([
      AssetSnapshot.countDocuments({ userId, date: { $gte: monthStart, $lte: today } }),
      AssetSnapshot.countDocuments({ userId, date: { $gte: yearStart,  $lte: today } }),
      AssetSnapshot.countDocuments({ userId, date: { $lte: today } })
    ]);

    await RankingRecord.findOneAndUpdate(
      { userId },
      {
        userId,
        nickname:    user.nickname,
        avatar:      user.avatar,
        exchange:    user.exchange,
        monthRate:   rates.monthRate,
        monthDays,
        yearRate:    rates.yearRate,
        yearDays,
        totalRate:   rates.cumRate,
        totalDays,
        totalAssets: snapshot.totalAssets,
        updatedAt:   new Date()
      },
      { upsert: true, new: true }
    );
  }
}

module.exports = new SnapshotService();
