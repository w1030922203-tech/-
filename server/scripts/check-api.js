// 检查用户API配置
const mongoose = require('mongoose');

async function checkAPI() {
  await mongoose.connect('mongodb://localhost:27017/crypto_contest');
  
  const { ApiConfig } = require('../models/index');
  
  const userId = 'test_1773552010650_3g9lvz';
  const configs = await ApiConfig.find({ userId });
  
  console.log('用户API配置:');
  console.log(JSON.stringify(configs.map(c => ({
    exchange: c.exchange,
    isValid: c.isValid,
    hasApiKey: !!c.apiKey,
    hasSecretKey: !!c.secretKey
  })), null, 2));
  
  process.exit(0);
}

checkAPI().catch(e => {
  console.error(e);
  process.exit(1);
});
