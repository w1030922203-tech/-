const { RankingRecord, ApiConfig, AssetSnapshot } = require('../models/index');
const User = require('../models/User');
const dayjs = require('dayjs');
const CryptoUtil = require('../utils/crypto');
const ExchangeService = require('./exchangeService');

// 刷新间隔：0（不缓存，每次都实时刷新）
const REFRESH_INTERVAL = 0;
// 内存缓存（已禁用）
const cache = new Map();
const lastRefreshTime = new Map();

class RankingService {

  // 月榜清零
  async resetMonthRanking() {
    await RankingRecord.updateMany({}, { $set:{ monthRate:0, monthDays:0, monthBaseAssets:0 } });
    console.log('[Ranking] 月榜已清零');
  }

  // 年榜清零
  async resetYearRanking() {
    await RankingRecord.updateMany({}, { $set:{ yearRate:0, yearDays:0, yearBaseAssets:0 } });
    console.log('[Ranking] 年榜已清零');
  }

  // 计算实时收益率
  async _calcRealtimeRates(userId, currentAssets) {
    // 使用与资产服务相同的收益率计算逻辑，确保数据一致性
    const assetsRoutes = require('../routes/assets');
    
    // 获取用户的净充值金额
    const configs = await ApiConfig.find({ userId, isValid: true });
    let totalNetDeposit = 0;
    
    for (const config of configs) {
      try {
        const apiKey = CryptoUtil.decrypt(config.apiKey);
        const secretKey = CryptoUtil.decrypt(config.secretKey);
        const passphrase = config.passphrase ? CryptoUtil.decrypt(config.passphrase) : '';
        
        // 获取从第一次快照到现在的净充值
        const firstSnap = await AssetSnapshot.findOne({ userId }).sort({ date: 1 }).lean();
        const since = firstSnap ? new Date(firstSnap.date).getTime() : 0;
        
        const netDeposit = await ExchangeService.getNetDeposit(
          config.exchange, apiKey, secretKey, passphrase, since
        );
        totalNetDeposit += netDeposit;
      } catch (e) {
        console.error(`[Ranking] 获取 ${config.exchange} 净充值失败:`, e.message);
      }
    }
    
    try {
      const rates = await assetsRoutes._calcRates(userId, currentAssets, totalNetDeposit);
      
      // 统计实际有交易的天数（使用 AssetSnapshot 记录数）
      const today = dayjs().format('YYYY-MM-DD');
      const d = dayjs(today);
      const monthStart = d.startOf('month').format('YYYY-MM-DD');
      const yearStart = d.startOf('year').format('YYYY-MM-DD');
      
      const [monthDays, yearDays] = await Promise.all([
        AssetSnapshot.countDocuments({ userId, date: { $gte: monthStart, $lte: today } }),
        AssetSnapshot.countDocuments({ userId, date: { $gte: yearStart, $lte: today } })
      ]);
      
      return { 
        ...rates, 
        monthDays, 
        yearDays 
      };
    } catch (e) {
      console.error(`[Ranking] 调用资产服务收益率计算失败:`, e.message);
      return { 
        profitAmount: 0, 
        cumRate: 0, 
        monthRate: 0, 
        yearRate: 0, 
        monthDays: 0, 
        yearDays: 0 
      };
    }
  }

  // 刷新用户实时资产和收益率（每次都从 API 获取实时数据）
  async refreshUserAssets(userId, forceRefresh = true) {
    console.log(`[Ranking] 用户 ${userId} 刷新实时数据`);
    
    try {
      const configs = await ApiConfig.find({ userId, isValid: true });
      if (!configs.length) return null;
      
      let totalAssets = 0;
      
      for (const config of configs) {
        try {
          const apiKey = CryptoUtil.decrypt(config.apiKey);
          const secretKey = CryptoUtil.decrypt(config.secretKey);
          const passphrase = config.passphrase ? CryptoUtil.decrypt(config.passphrase) : '';
          
          const balances = await ExchangeService.getBalances(
            config.exchange, apiKey, secretKey, passphrase
          );
          
          for (const b of balances) {
            if (b.valueUSDT > 0.01) {
              // 只统计现货/理财余额，以及合约的 BALANCE/NONE 条目（避免重复计算仓位）
              if (b.account !== 'futures' || b.side === 'BALANCE' || b.side === 'NONE') {
                totalAssets += b.valueUSDT;
              }
            }
          }
        } catch (e) {
          console.error(`[Ranking] ${config.exchange} API失败:`, e.message);
        }
      }
      
      if (totalAssets > 0) {
        const user = await User.findOne({ openid: userId });
        if (user) {
          // 计算实时收益率
          const rates = await this._calcRealtimeRates(userId, totalAssets);
          
          const result = {
            userId,
            nickname: user.nickname,
            avatar: user.avatar,
            exchange: user.exchange,
            totalAssets: +totalAssets.toFixed(2),
            ...rates,
            updatedAt: new Date()
          };
          
          // 更新排行榜记录
          await RankingRecord.findOneAndUpdate(
            { userId },
            { $set: result },
            { upsert: true, new: true }
          );
          
          // 缓存结果（已禁用）
          cache.set(userId, result);
          lastRefreshTime.set(userId, Date.now());
          
          console.log(`[Ranking] 用户 ${userId} 已刷新: 资产=${totalAssets.toFixed(2)}, 收益率=${rates.cumRate}%`);
          return result;
        }
      }
      
      return null;
    } catch (e) {
      console.error(`[Ranking] 刷新用户 ${userId} 资产失败:`, e.message);
      return cache.get(userId);
    }
  }

  // 获取单个用户的实时数据（与 /api/assets/realtime 使用相同的计算逻辑）
  async getUserRealtimeData(userId) {
    try {
      const configs = await ApiConfig.find({ userId, isValid: true });
      if (!configs.length) {
        return null;
      }
      
      let totalAssets = 0;
      
      // 获取所有 API 的实时资产
      for (const config of configs) {
        try {
          const apiKey = CryptoUtil.decrypt(config.apiKey);
          const secretKey = CryptoUtil.decrypt(config.secretKey);
          const passphrase = config.passphrase ? CryptoUtil.decrypt(config.passphrase) : '';
          
          const balances = await ExchangeService.getBalances(config.exchange, apiKey, secretKey, passphrase);
          for (const b of balances) {
            if (b.valueUSDT > 0.01) {
              totalAssets += b.valueUSDT;
            }
          }
        } catch (e) {
          console.error(`[Ranking] 获取用户 ${userId} API 资产失败:`, e.message);
        }
      }
      
      // 使用与 /api/assets/realtime 相同的收益率计算逻辑
      const rates = await this._calcRealtimeRates(userId, totalAssets);
      
      return {
        totalAssets,
        ...rates
      };
    } catch (e) {
      console.error(`[Ranking] 获取用户 ${userId} 实时数据失败:`, e.message);
      return null;
    }
  }

  // 获取排行榜列表（刷新每个用户的实时数据后返回）
  async getRankingList(period, page=1, limit=20, myUserId=null) {
    const rateField = `${period}Rate`;
    const daysField = `${period}Days`;
    const minDays = period==='month'?25:period==='year'?250:0;

    // 获取所有已审核通过的用户
    const User = require('../models/User');
    const approvedUsers = await User.find({ status: 'approved' }).select('openid').lean();
    const approvedUserIds = approvedUsers.map(u => u.openid);
    
    // 先刷新所有用户的实时数据
    console.log('[Ranking] 开始刷新所有用户数据');
    const batchSize = 5;
    for (let i = 0; i < approvedUsers.length; i += batchSize) {
      const batch = approvedUsers.slice(i, i + batchSize);
      const promises = batch.map(user => this.refreshUserAssets(user.openid, true));
      await Promise.all(promises);
    }
    console.log('[Ranking] 已刷新所有用户数据');
    
    // 从数据库读取排行榜数据（刚刚刷新过）
    const allRecords = await RankingRecord.find({ userId: { $in: approvedUserIds } }).lean();
    
    // 过滤：只统计有收益率的用户
    const filteredRecords = allRecords.filter(item => {
      const days = item[daysField] || 0;
      return days > 0;
    });
    
    // 按收益率排序
    filteredRecords.sort((a, b) => (b[rateField] || 0) - (a[rateField] || 0));

    const total = filteredRecords.length;
    const list = filteredRecords.slice((page-1)*limit, page*limit);

    return {
      total,
      list: list.map((item, i) => ({
        rank: (page-1)*limit + i + 1,
        userId: item.userId,
        nickname: item.nickname,
        avatar: item.avatar,
        exchange: item.exchange,
        rate: parseFloat(item[rateField] || 0).toFixed(2),
        days: item[daysField] || 0,
        totalAssets: parseFloat(item.totalAssets || 0).toFixed(2),
        qualified: minDays === 0 || (item[daysField] || 0) >= minDays,
        isMe: item.userId === myUserId,
        monthRate: parseFloat(item.monthRate || 0).toFixed(2),
        yearRate: parseFloat(item.yearRate || 0).toFixed(2),
        totalRate: parseFloat(item.cumRate || 0).toFixed(2)
      }))
    };
  }

  // 获取某用户在某榜的排名（实时）
  async getMyRank(userId, period) {
    const rateField = `${period}Rate`;
    const daysField = `${period}Days`;
    const minDays = period==='month'?25:period==='year'?250:0;

    // 先刷新自己的数据
    const myData = await this.refreshUserAssets(userId);
    if (!myData) return null;

    // 获取所有用户的该周期收益率来排名
    const allRecords = await RankingRecord.find({}).select(`userId ${rateField}`).lean();
    const myRate = myData[rateField] || 0;
    
    // 计算排名：比自己收益率高的人数 + 1
    const above = allRecords.filter(r => (r[rateField] || 0) > myRate).length;

    return {
      rank: above + 1,
      rate: parseFloat(myRate || 0).toFixed(2),
      days: myData[daysField] || 0,
      qualified: minDays === 0 || (myData[daysField] || 0) >= minDays,
      totalAssets: parseFloat(myData.totalAssets || 0).toFixed(2)
    };
  }

  // 首页 Top20（直接从数据库读取，数据由 /assets/realtime 实时更新）
  async getTop3() {
    // 只获取已审核通过的用户
    const User = require('../models/User');
    const approvedUsers = await User.find({ status: 'approved' }).select('openid').lean();
    const approvedUserIds = approvedUsers.map(u => u.openid);
    
    // 直接从数据库读取排行榜数据（不重新计算）
    const allRecords = await RankingRecord.find({ userId: { $in: approvedUserIds } }).lean();
    console.log('[Ranking] getTop3 - 已审核用户记录数:', allRecords.length);
    
    const get = (period, minDays, limit=20) => {
      const rateField = `${period}Rate`;
      const daysField = `${period}Days`;
      
      // 过滤：只统计有实际天数的用户（绑定了 API 且有交易记录）
      const filtered = allRecords.filter(item => {
        const days = item[daysField] || 0;
        const rate = item[rateField] || 0;
        console.log(`[Ranking] getTop3 - ${period} 用户:`, item.userId, 'days:', days, 'rate:', rate);
        return days > 0; // 只有有统计天数的用户才参与排名
      });
      console.log(`[Ranking] getTop3 - ${period} 参与排名数:`, filtered.length);
      
      return filtered
        .sort((a, b) => (b[rateField] || 0) - (a[rateField] || 0))
        .slice(0, limit)
        .map((item, i) => ({
          rank: i + 1,
          userId: item.userId,
          nickname: item.nickname,
          avatar: item.avatar,
          exchange: item.exchange,
          days: item[daysField] || 0,
          rate: parseFloat(item[rateField] || 0).toFixed(2),
          totalAssets: parseFloat(item.totalAssets || 0).toFixed(2),
          qualified: (item[daysField] || 0) >= minDays  // 只影响获奖资格，不影响排名
        }));
    };

    return {
      month: get('month', 25, 20),
      year: get('year', 250, 20),
      total: get('total', 0, 20)
    };
  }
}

module.exports = new RankingService();
