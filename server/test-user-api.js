const mongoose = require('mongoose');
const axios = require('axios');
const crypto = require('crypto');
require('dotenv').config();

async function testUserApi() {
  try {
    await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/crypto-contest');
    
    const { ApiConfig } = require('./models');
    const config = await ApiConfig.findOne({ userId: 'oj1Uz3f6etWyDAhyUYEGjUs_e578' });
    
    if (!config) {
      console.log('未找到API配置');
      process.exit(1);
    }
    
    const CryptoUtil = require('./utils/crypto');
    
    console.log('测试用户API配置:');
    console.log(`  交易所: ${config.exchange}`);
    console.log(`  API Key: ${config.apiKey.substring(0, 10)}...`);
    console.log(`  isValid: ${config.isValid}`);
    console.log('');
    
    // 解密 API Key
    const apiKey = CryptoUtil.decrypt(config.apiKey);
    const secretKey = CryptoUtil.decrypt(config.secretKey);
    
    console.log('解密后:');
    console.log(`  API Key: ${apiKey.substring(0, 10)}...`);
    console.log(`  Secret Key: ${secretKey.substring(0, 10)}...`);
    console.log('');
    
    // 测试现货账户
    console.log('测试现货账户API...');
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
      const balances = res.data.balances.filter(b => parseFloat(b.free) + parseFloat(b.locked) > 0);
      console.log('  资产数量:', balances.length);
      if (balances.length > 0) {
        console.log('  资产列表:', balances.map(b => b.asset).join(', '));
      }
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
      console.log('  可用余额:', res.data.availableBalance);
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
  } catch (e) {
    console.error('错误:', e.message);
    process.exit(1);
  }
}

testUserApi();
