const mongoose = require('mongoose');
require('dotenv').config();

async function clearRankingCache() {
  try {
    await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/crypto-contest');
    
    // 清除内存缓存
    const RankingService = require('./services/rankingService');
    
    // 通过反射获取缓存对象
    const cache = RankingService.cache || new Map();
    const lastRefreshTime = RankingService.lastRefreshTime || new Map();
    
    console.log('清除前缓存大小:', cache.size);
    console.log('清除前刷新时间记录数:', lastRefreshTime.size);
    
    // 清除所有缓存
    cache.clear();
    lastRefreshTime.clear();
    
    console.log('清除后缓存大小:', cache.size);
    console.log('清除后刷新时间记录数:', lastRefreshTime.size);
    
    console.log('✓ 排行榜缓存已清除');
    
    await mongoose.disconnect();
  } catch (e) {
    console.error('错误:', e.message);
    process.exit(1);
  }
}

clearRankingCache();
