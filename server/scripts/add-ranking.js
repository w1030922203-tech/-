// 为用户添加排名记录（测试用）
const mongoose = require('mongoose');

async function addRankingRecord() {
  await mongoose.connect('mongodb://localhost:27017/crypto_contest');
  
  const { RankingRecord } = require('../models/index');
  
  // 为新测试用户创建排名记录
  const userId = 'test_1773552010650_3g9lvz';
  
  await RankingRecord.findOneAndUpdate(
    { userId },
    {
      userId,
      nickname: '新测试用户',
      avatar: '',
      exchange: 'okx',
      monthRate: 15.5,
      monthDays: 5,
      yearRate: 15.5,
      yearDays: 5,
      totalRate: 15.5,
      totalDays: 5,
      totalAssets: 10000,
      updatedAt: new Date()
    },
    { upsert: true, new: true }
  );
  
  console.log('排名记录已创建');
  process.exit(0);
}

addRankingRecord().catch(e => {
  console.error(e);
  process.exit(1);
});
