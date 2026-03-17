const mongoose = require('mongoose');
require('dotenv').config();

async function checkAllApi() {
  try {
    await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/crypto-contest');
    
    const User = require('./models/User');
    const users = await User.find({ 'apiConfig.apiKey': { $exists: true } }).select('nickname apiConfig');
    
    console.log('所有有API配置的用户:\n');
    for (const user of users) {
      console.log(`用户: ${user.nickname}`);
      console.log(`  交易所: ${user.apiConfig.exchange}`);
      console.log(`  API Key: ${user.apiConfig.apiKey ? user.apiConfig.apiKey.substring(0, 10) + '...' : '无'}`);
      console.log(`  isValid: ${user.apiConfig.isValid}`);
      console.log('');
    }
    
    await mongoose.disconnect();
  } catch (e) {
    console.error('错误:', e.message);
    process.exit(1);
  }
}

checkAllApi();
