const mongoose = require('mongoose');
mongoose.connect('mongodb://localhost:27017/crypto_contest').then(async () => {
  const AssetSnapshot = require('./models/AssetSnapshot');
  const count = await AssetSnapshot.countDocuments({ userId: 'oj1Uz3f6etWyDAhyUYEGjUs_e578' });
  console.log('总快照数:', count);
  
  const today = new Date().toISOString().split('T')[0];
  const d = new Date();
  const monthStart = new Date(d.getFullYear(), d.getMonth(), 1).toISOString().split('T')[0];
  const monthCount = await AssetSnapshot.countDocuments({ userId: 'oj1Uz3f6etWyDAhyUYEGjUs_e578', date: { $gte: monthStart } });
  console.log('本月快照数:', monthCount, '(从', monthStart, '开始)');
  
  const first = await AssetSnapshot.findOne({ userId: 'oj1Uz3f6etWyDAhyUYEGjUs_e578' }).sort({ date: 1 });
  console.log('第一条:', first?.date);
  
  process.exit(0);
}).catch(e => { console.error(e); process.exit(1); });
