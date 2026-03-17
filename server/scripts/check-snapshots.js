// 检查用户的快照数据
const mongoose = require('mongoose');

async function checkSnapshots() {
  await mongoose.connect('mongodb://localhost:27017/crypto_contest');
  
  const AssetSnapshot = require('../models/AssetSnapshot');
  const userId = 'oj1Uz3f6etWyDAhyUYEGjUs_e578';
  
  const snapshots = await AssetSnapshot.find({ userId }).sort({ date: -1 }).limit(5);
  
  console.log(`用户 ${userId} 的快照记录:`);
  console.log(`总记录数: ${await AssetSnapshot.countDocuments({ userId })}`);
  console.log('\n最近5条记录:');
  snapshots.forEach(s => {
    console.log(`  日期: ${s.date}, 总资产: ${s.totalAssets}, 月收益率: ${s.monthRate}, 年收益率: ${s.yearRate}`);
  });
  
  process.exit(0);
}

checkSnapshots().catch(e => {
  console.error(e);
  process.exit(1);
});
