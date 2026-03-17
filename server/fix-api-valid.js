const mongoose = require('mongoose');
require('dotenv').config();

async function fixApiValid() {
  try {
    await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/crypto-contest');
    
    const User = require('./models/User');
    
    // 找到所有有 apiKey 但 isValid 不为 true 的用户
    const result = await User.updateMany(
      { 
        'apiConfig.apiKey': { $exists: true, $ne: '' },
        $or: [
          { 'apiConfig.isValid': { $exists: false } },
          { 'apiConfig.isValid': false }
        ]
      },
      { $set: { 'apiConfig.isValid': true } }
    );
    
    console.log('修复完成:', result.modifiedCount, '个用户');
    
    // 显示修复后的用户
    const users = await User.find({ 'apiConfig.isValid': true }).select('nickname apiConfig.exchange');
    console.log('\n有效的API配置用户:');
    for (const user of users) {
      console.log(`- ${user.nickname}: ${user.apiConfig.exchange}`);
    }
    
    await mongoose.disconnect();
  } catch (e) {
    console.error('错误:', e.message);
    process.exit(1);
  }
}

fixApiValid();
