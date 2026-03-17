const mongoose = require('mongoose');
require('dotenv').config();

async function checkApiConfig() {
  try {
    await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/crypto-contest');
    
    const User = require('./models/User');
    const users = await User.find({ 'apiConfig.isValid': true }).select('nickname apiConfig.exchange apiConfig.isValid');
    
    console.log('有效的API配置用户:\n');
    for (const user of users) {
      console.log(`- ${user.nickname}: ${user.apiConfig.exchange}, isValid: ${user.apiConfig.isValid}`);
    }
    
    await mongoose.disconnect();
  } catch (e) {
    console.error('错误:', e.message);
    process.exit(1);
  }
}

checkApiConfig();
