// 手动触发用户快照
const mongoose = require('mongoose');

async function triggerSnapshot() {
  await mongoose.connect('mongodb://localhost:27017/crypto_contest');
  
  const SnapshotService = require('../services/snapshotService');
  const dayjs = require('dayjs');
  
  const userId = 'oj1Uz3f6etWyDAhyUYEGjUs_e578';
  const today = dayjs().format('YYYY-MM-DD');
  
  console.log(`正在为用户 ${userId} 生成 ${today} 的快照...`);
  
  // 删除今天的旧快照（如果存在）
  const AssetSnapshot = require('../models/AssetSnapshot');
  await AssetSnapshot.deleteOne({ userId, date: today });
  
  // 生成新快照
  const snapshot = await SnapshotService.takeUserSnapshot(userId, today);
  
  if (snapshot) {
    console.log('快照生成成功！');
    console.log('总资产:', snapshot.totalAssets);
    console.log('持仓数量:', snapshot.holdings.length);
    console.log('合约持仓:');
    snapshot.holdings.filter(h => h.account === 'futures').forEach(h => {
      console.log(`  ${h.symbol}: side=${h.side}, roe=${h.roe}%, leverage=${h.leverage}x`);
    });
  } else {
    console.log('快照生成失败');
  }
  
  process.exit(0);
}

triggerSnapshot().catch(e => {
  console.error(e);
  process.exit(1);
});
