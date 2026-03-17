const mongoose = require('mongoose');
require('dotenv').config();

async function checkApiConfig() {
  try {
    await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/crypto-contest');
    
    const { ApiConfig } = require('./models');
    const configs = await ApiConfig.find({}).select('userId exchange isValid updatedAt');
    
    console.log('所有API配置:\n');
    for (const config of configs) {
      console.log(`用户ID: ${config.userId}`);
      console.log(`  交易所: ${config.exchange}`);
      console.log(`  isValid: ${config.isValid}`);
      console.log(`  更新时间: ${config.updatedAt}`);
      console.log('');
    }
    
    console.log(`总计: ${configs.length} 个API配置`);
    
    await mongoose.disconnect();
  } catch (e) {
    console.error('错误:', e.message);
    process.exit(1);
  }
}

checkApiConfig();
