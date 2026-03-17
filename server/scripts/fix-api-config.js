// 修复API配置为有效
const mongoose = require('mongoose');

async function fixApiConfig() {
  await mongoose.connect('mongodb://localhost:27017/crypto_contest');
  
  const { ApiConfig } = require('../models/index');
  const userId = 'oj1Uz3f6etWyDAhyUYEGjUs_e578';
  
  const result = await ApiConfig.updateMany(
    { userId },
    { $set: { isValid: true } }
  );
  
  console.log(`已修复 ${result.modifiedCount} 个API配置`);
  
  // 验证
  const configs = await ApiConfig.find({ userId });
  console.log(`\n当前配置状态:`);
  configs.forEach((c, i) => {
    console.log(`  配置 ${i+1}: isValid=${c.isValid}`);
  });
  
  process.exit(0);
}

fixApiConfig().catch(e => {
  console.error(e);
  process.exit(1);
});
