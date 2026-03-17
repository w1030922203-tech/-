// 检查用户的API配置
const mongoose = require('mongoose');

async function checkApiConfig() {
  await mongoose.connect('mongodb://localhost:27017/crypto_contest');
  
  const { ApiConfig } = require('../models/index');
  const userId = 'oj1Uz3f6etWyDAhyUYEGjUs_e578';
  
  const configs = await ApiConfig.find({ userId });
  
  console.log(`用户 ${userId} 的API配置:`);
  console.log(`总配置数: ${configs.length}`);
  configs.forEach((c, i) => {
    console.log(`\n配置 ${i+1}:`);
    console.log(`  交易所: ${c.exchange}`);
    console.log(`  是否有效: ${c.isValid}`);
    console.log(`  API Key: ${c.apiKey ? '已设置' : '未设置'}`);
    console.log(`  Secret Key: ${c.secretKey ? '已设置' : '未设置'}`);
  });
  
  process.exit(0);
}

checkApiConfig().catch(e => {
  console.error(e);
  process.exit(1);
});
