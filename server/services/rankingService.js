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

  // 月榜清零并重新统计
  async resetMonthRanking() {
    console.log('[Ranking] 开始月榜清零...');
    await RankingRecord.updateMany({}, { $set:{ monthRate:0, monthDays:0, monthBaseAssets:0 } });
    console.log('[Ranking] 月榜已清零，开始重新统计所有用户...');
    
    // 重新统计所有已审核用户的收益率
    const approvedUsers = await User.find({ status: 'approved' }).select('openid').lean();
    for (const u of approvedUsers) {
      try {
        await this.refreshUserAssets(u.openid);
      } catch (e) {
        console.error(`[Ranking] 刷新用户 ${u.openid} 失败:`, e.message);
      }
    }
    console.log('[Ranking] 月榜重新统计完成');
  }

  // 年榜清零并重新统计
  async resetYearRanking() {
    console.log('[Ranking] 开始年榜清零...');
    await RankingRecord.updateMany({}, { $set:{ yearRate:0, yearDays:0, yearBaseAssets:0 } });
    console.log('[Ranking] 年榜已清零，开始重新统计所有用户...');
    
    // 重新统计所有已审核用户的收益率
    const approvedUsers = await User.find({ status: 'approved' }).select('openid').lean();
    for (const u of approvedUsers) {
      try {
        await this.refreshUserAssets(u.openid);
      } catch (e) {
        console.error(`[Ranking] 刷新用户 ${u.openid} 失败:`, e.message);
      }
    }
    console.log('[Ranking] 年榜重新统计完成');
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
        let since = 0;
        if (firstSnap) {
          if (firstSnap.date === 'INITIAL' && firstSnap.createdAt) {
            since = new Date(firstSnap.createdAt).getTime();
          } else {
            since = new Date(firstSnap.date).getTime();
          }
          if (isNaN(since)) {
            const sinceUser = await User.findOne({ openid: userId });
            since = sinceUser ? new Date(sinceUser.createdAt).getTime() : 0;
          }
        }
        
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
        AssetSnapshot.distinct('date', { userId, date: { $gte: monthStart, $lte: today, $ne: 'INITIAL' } }).then(dates => dates.length),
        AssetSnapshot.distinct('date', { userId, date: { $gte: yearStart, $lte: today, $ne: 'INITIAL' } }).then(dates => dates.length)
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
      let hasFutures = false;
      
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
              if (b.account === 'futures' && b.side !== 'BALANCE' && b.side !== 'NONE') {
                hasFutures = true;
              }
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
          const rates = await this._calcRealtimeRates(userId, totalAssets);
          
          const today = dayjs().format('YYYY-MM-DD');
          const d = dayjs(today);
          const monthStart = d.startOf('month').format('YYYY-MM-DD');
          const yearStart = d.startOf('year').format('YYYY-MM-DD');
          
          const firstSnap = await AssetSnapshot.findOne({ userId, date: 'INITIAL' }).lean();
          const initAssets = (firstSnap && firstSnap.totalAssets > 0) ? firstSnap.totalAssets : totalAssets;
          
          let monthBaseAssets = initAssets;
          const monthStartSnap = await AssetSnapshot.findOne({ userId, date: monthStart }).lean();
          if (monthStartSnap && monthStartSnap.totalAssets > 0) {
            monthBaseAssets = monthStartSnap.totalAssets;
          } else {
            const firstMonthSnap = await AssetSnapshot.findOne({
              userId,
              date: { $gte: monthStart, $ne: 'INITIAL' }
            }).sort({ date: 1 }).lean();
            if (firstMonthSnap && firstMonthSnap.totalAssets > 0) {
              monthBaseAssets = firstMonthSnap.totalAssets;
            }
          }
          
          let yearBaseAssets = initAssets;
          const yearStartSnap = await AssetSnapshot.findOne({ userId, date: yearStart }).lean();
          if (yearStartSnap && yearStartSnap.totalAssets > 0) {
            yearBaseAssets = yearStartSnap.totalAssets;
          }
          
          const result = {
            userId,
            nickname: user.nickname,
            avatar: user.avatar,
            exchange: user.exchange,
            hasFutures,
            totalAssets: +totalAssets.toFixed(2),
            profitAmount: rates.profitAmount || 0,
            monthRate: rates.monthRate,
            monthDays: rates.monthDays,
            monthBaseAssets,
            yearRate: rates.yearRate,
            yearDays: rates.yearDays,
            yearBaseAssets,
            totalRate: rates.cumRate,
            totalDays: rates.monthDays + rates.yearDays,
            totalBaseAssets: initAssets,
            updatedAt: new Date()
          };
          
          // 更新排行榜记录
          const existingRecord = await RankingRecord.findOne({ userId }).lean();
          const finalHasFutures = hasFutures || (existingRecord?.hasFutures === true);
          result.hasFutures = finalHasFutures;
          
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
        monthRate: rates.monthRate,
        monthDays: rates.monthDays,
        yearRate: rates.yearRate,
        yearDays: rates.yearDays,
        cumRate: rates.cumRate
      };
    } catch (e) {
      console.error(`[Ranking] 获取用户 ${userId} 实时数据失败:`, e.message);
      return null;
    }
  }

  // 获取排行榜列表（直接从数据库读取，不主动刷新）
  async getRankingList(period, page=1, limit=20, myUserId=null) {
    const rateField = `${period}Rate`;
    const daysField = `${period}Days`;
    const minDays = period==='month'?25:period==='year'?250:0;

    // 获取所有已审核通过的用户
    const User = require('../models/User');
    const approvedUsers = await User.find({ status: 'approved' }).select('openid').lean();
    const approvedUserIds = approvedUsers.map(u => u.openid);
    
    // 直接从数据库读取排行榜数据（不主动刷新）
    const allRecords = await RankingRecord.find({ userId: { $in: approvedUserIds } }).lean();
    
    // 过滤：只统计有快照数据的用户（days > 0）
    const filteredRecords = allRecords.filter(item => {
      return item.hasFutures === true;
    });
    
    // 按收益率排序
    filteredRecords.sort((a, b) => (b[rateField] || 0) - (a[rateField] || 0));

    const total = filteredRecords.length;
    const list = filteredRecords.slice((page-1)*limit, page*limit);

    return {
      total,
      list: list.map((item, i) => {
        let avatarUrl = item.avatar || '';
        if (avatarUrl && avatarUrl.startsWith('/')) {
          avatarUrl = `https://hhghg.exiaztv.cn${avatarUrl}`;
        }
        return {
          rank: (page-1)*limit + i + 1,
          userId: item.userId,
          nickname: item.nickname,
          avatar: avatarUrl,
          exchange: item.exchange,
          rate: parseFloat(item[rateField] || 0).toFixed(2),
          days: item[daysField] || 0,
          totalAssets: parseFloat(item.totalAssets || 0).toFixed(2),
          qualified: minDays === 0 || (item[daysField] || 0) >= minDays,
          isMe: item.userId === myUserId,
          monthRate: parseFloat(item.monthRate || 0).toFixed(2),
          yearRate: parseFloat(item.yearRate || 0).toFixed(2),
          totalRate: parseFloat(item.totalRate || 0).toFixed(2)
        };
      })
    };
  }

  // 获取某用户在某榜的排名（从数据库读取，不主动刷新）
  async getMyRank(userId, period) {
    const rateField = `${period}Rate`;
    const daysField = `${period}Days`;
    const minDays = period==='month'?25:period==='year'?250:0;

    const myData = await RankingRecord.findOne({ userId }).lean();
    if (!myData) return null;

    const myRate = myData[rateField] || 0;
    const myDays = myData[daysField] || 0;
    
    const VirtualUserService = require('./virtualUserService');
    const isVirtual = VirtualUserService.isVirtualUser(userId);
    
    if (!myData.hasFutures && !isVirtual) {
      return {
        rank: 0,
        rate: parseFloat(myRate || 0).toFixed(2),
        days: myDays,
        qualified: false,
        totalAssets: parseFloat(myData.totalAssets || 0).toFixed(2)
      };
    }

    const allRecords = await RankingRecord.find({}).select(`userId ${rateField} ${daysField} hasFutures`).lean();
    
    const qualifiedRecords = allRecords.filter(r => r.hasFutures === true || VirtualUserService.isVirtualUser(r.userId));
    
    const above = qualifiedRecords.filter(r => (r[rateField] || 0) > myRate).length;

    return {
      rank: above + 1,
      rate: parseFloat(myRate || 0).toFixed(2),
      days: myDays,
      qualified: minDays === 0 || myDays >= minDays,
      totalAssets: parseFloat(myData.totalAssets || 0).toFixed(2)
    };
  }

  // 首页 Top20（直接从数据库读取，数据由 /assets/realtime 实时更新）
  async getTop3() {
    // 只获取已审核通过的用户
    const User = require('../models/User');
    const approvedUsers = await User.find({ status: 'approved' }).select('openid').lean();
    const approvedUserIds = approvedUsers.map(u => u.openid);
    
    // 获取虚拟用户ID
    const VirtualUserService = require('./virtualUserService');
    const virtualUserIds = VirtualUserService.getAllVirtualUsers().map(u => u.openid);
    
    // 合并用户ID列表
    const allUserIds = [...approvedUserIds, ...virtualUserIds];
    
    // 直接从数据库读取排行榜数据（不重新计算）
    const allRecords = await RankingRecord.find({ userId: { $in: allUserIds } }).lean();
    console.log('[Ranking] getTop3 - 已审核用户记录数:', allRecords.length);
    
    const get = (period, minDays, limit=20) => {
      const rateField = `${period}Rate`;
      const daysField = `${period}Days`;
      
      const filtered = allRecords.filter(item => {
        return item.hasFutures === true || VirtualUserService.isVirtualUser(item.userId);
      });
      console.log(`[Ranking] getTop3 - ${period} 参与排名数:`, filtered.length);
      
      return filtered
        .sort((a, b) => (b[rateField] || 0) - (a[rateField] || 0))
        .slice(0, limit)
        .map((item, i) => {
          let avatarUrl = item.avatar || '';
          if (avatarUrl && avatarUrl.startsWith('/')) {
            avatarUrl = `https://hhghg.exiaztv.cn${avatarUrl}`;
          }
          return {
            rank: i + 1,
            userId: item.userId,
            nickname: item.nickname,
            avatar: avatarUrl,
            exchange: item.exchange,
            days: item[daysField] || 0,
            rate: parseFloat(item[rateField] || 0).toFixed(2),
            totalAssets: parseFloat(item.totalAssets || 0).toFixed(2),
            qualified: (item[daysField] || 0) >= minDays
          };
        });
    };

    return {
      month: get('month', 25, 3),
      year: get('year', 250, 3),
      total: get('total', 0, 3)
    };
  }
}

module.exports = new RankingService();
