const mongoose = require('mongoose');
require('dotenv').config();

async function listUsers() {
  try {
    await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/crypto-contest');
    
    const User = require('./models/User');
    const users = await User.find({}).select('nickname openid apiConfig createdAt');
    
    console.log('所有用户:\n');
    for (const user of users) {
      console.log(`用户: ${user.nickname}`);
      console.log(`  OpenID: ${user.openid}`);
      console.log(`  创建时间: ${user.createdAt}`);
      console.log(`  API配置: ${user.apiConfig ? '有' : '无'}`);
      if (user.apiConfig) {
        console.log(`    - 交易所: ${user.apiConfig.exchange || '无'}`);
        console.log(`    - API Key: ${user.apiConfig.apiKey ? user.apiConfig.apiKey.substring(0, 10) + '...' : '无'}`);
        console.log(`    - isValid: ${user.apiConfig.isValid}`);
      }
      console.log('');
    }
    
    console.log(`总计: ${users.length} 个用户`);
    
    await mongoose.disconnect();
  } catch (e) {
    console.error('错误:', e.message);
    process.exit(1);
  }
}

listUsers();
