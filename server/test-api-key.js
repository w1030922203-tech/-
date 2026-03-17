const axios = require('axios');
const crypto = require('crypto');

// 测试 API Key 是否有效
async function testApiKey() {
  // 从数据库获取 API Key
  const mongoose = require('mongoose');
  require('dotenv').config();
  
  await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/crypto-contest');
  
  const User = require('./models/User');
  const user = await User.findOne({ 'apiConfig.isValid': true });
  
  if (!user) {
    console.log('没有找到有效的API配置');
    process.exit(1);
  }
  
  console.log('测试用户:', user.nickname);
  console.log('交易所:', user.apiConfig.exchange);
  console.log('API Key:', user.apiConfig.apiKey.substring(0, 10) + '...');
  
  const apiKey = user.apiConfig.apiKey;
  const secretKey = user.apiConfig.secretKey;
  
  // 测试现货账户
  console.log('\n测试现货账户API...');
  try {
    const timestamp = Date.now();
    const query = `timestamp=${timestamp}`;
    const signature = crypto.createHmac('sha256', secretKey).update(query).digest('hex');
    
    const res = await axios.get('https://api.binance.com/api/v3/account', {
      headers: { 'X-MBX-APIKEY': apiKey },
      params: { timestamp, signature },
      timeout: 10000
    });
    
    console.log('✓ 现货API调用成功');
    console.log('  账户权限:', res.data.permissions);
    console.log('  资产数量:', res.data.balances.filter(b => parseFloat(b.free) + parseFloat(b.locked) > 0).length);
  } catch (e) {
    console.log('✗ 现货API调用失败');
    console.log('  错误:', e.message);
    if (e.response) {
      console.log('  状态码:', e.response.status);
      console.log('  错误码:', e.response.data.code);
      console.log('  错误信息:', e.response.data.msg);
    }
  }
  
  // 测试合约账户
  console.log('\n测试合约账户API...');
  try {
    const timestamp = Date.now();
    const query = `timestamp=${timestamp}`;
    const signature = crypto.createHmac('sha256', secretKey).update(query).digest('hex');
    
    const res = await axios.get('https://fapi.binance.com/fapi/v2/account', {
      headers: { 'X-MBX-APIKEY': apiKey },
      params: { timestamp, signature },
      timeout: 10000
    });
    
    console.log('✓ 合约API调用成功');
    console.log('  总资产:', res.data.totalWalletBalance);
  } catch (e) {
    console.log('✗ 合约API调用失败');
    console.log('  错误:', e.message);
    if (e.response) {
      console.log('  状态码:', e.response.status);
      console.log('  错误码:', e.response.data.code);
      console.log('  错误信息:', e.response.data.msg);
    }
  }
  
  await mongoose.disconnect();
}

testApiKey();
