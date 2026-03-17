// 检查所有API配置
const mongoose = require('mongoose');

async function checkAPI() {
  await mongoose.connect('mongodb://localhost:27017/crypto_contest');
  
  const { ApiConfig } = require('../models/index');
  
  const configs = await ApiConfig.find({});
  
  console.log('所有API配置:');
  configs.forEach(c => {
    console.log(`- 用户: ${c.userId}, 交易所: ${c.exchange}, 有效: ${c.isValid}`);
  });
  
  process.exit(0);
}

checkAPI().catch(e => {
  console.error(e);
  process.exit(1);
});
