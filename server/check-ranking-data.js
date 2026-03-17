const mongoose = require('mongoose');
require('dotenv').config();

async function checkRankingData() {
  try {
    await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/crypto-contest');
    
    const { RankingRecord } = require('./models');
    const records = await RankingRecord.find({}).select('userId nickname totalAssets monthRate yearRate totalRate updatedAt').lean();
    
    console.log('排行榜数据:\n');
    for (const record of records) {
      console.log(`用户: ${record.nickname}`);
      console.log(`  总资产: ${record.totalAssets} USDT`);
      console.log(`  月收益率: ${record.monthRate}%`);
      console.log(`  年收益率: ${record.yearRate}%`);
      console.log(`  总收益率: ${record.totalRate}%`);
      console.log(`  更新时间: ${record.updatedAt}`);
      console.log('');
    }
    
    await mongoose.disconnect();
  } catch (e) {
    console.error('错误:', e.message);
    process.exit(1);
  }
}

checkRankingData();
