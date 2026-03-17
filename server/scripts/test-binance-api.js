// 测试币安API返回的数据
const axios = require('axios');
const crypto = require('crypto');

async function testBinanceAPI() {
  // 从数据库获取用户的API配置
  const mongoose = require('mongoose');
  await mongoose.connect('mongodb://localhost:27017/crypto_contest');
  
  const { ApiConfig } = require('../models/index');
  const CryptoUtil = require('../utils/crypto');
  
  // 获取第一个币安配置
  const config = await ApiConfig.findOne({ exchange: 'binance' });
  if (!config) {
    console.log('没有找到币安API配置');
    process.exit(0);
  }
  
  const apiKey = CryptoUtil.decrypt(config.apiKey);
  const secretKey = CryptoUtil.decrypt(config.secretKey);
  
  console.log('========== 币安API测试 ==========\n');
  
  // 1. 测试现货账户
  try {
    const timestamp = Date.now();
    const query = `timestamp=${timestamp}`;
    const signature = crypto.createHmac('sha256', secretKey).update(query).digest('hex');
    
    const res = await axios.get('https://api.binance.com/api/v3/account', {
      headers: { 'X-MBX-APIKEY': apiKey },
      params: { timestamp, signature },
      timeout: 10000
    });
    
    const balances = res.data.balances.filter(b => parseFloat(b.free) + parseFloat(b.locked) > 0);
    console.log('【现货账户】');
    console.log('资产列表:', balances.map(b => `${b.asset}: ${parseFloat(b.free) + parseFloat(b.locked)}`).join(', '));
    const spotTotal = balances.reduce((sum, b) => sum + (parseFloat(b.free) + parseFloat(b.locked)), 0);
    console.log('现货总计:', spotTotal, 'USDT\n');
  } catch (e) {
    console.error('现货账户获取失败:', e.message);
  }
  
  // 2. 测试理财账户
  try {
    const timestamp = Date.now();
    const query = `timestamp=${timestamp}`;
    const signature = crypto.createHmac('sha256', secretKey).update(query).digest('hex');
    
    const res = await axios.get('https://api.binance.com/sapi/v1/simple-earn/flexible/position', {
      headers: { 'X-MBX-APIKEY': apiKey },
      params: { timestamp, signature },
      timeout: 10000
    });
    
    console.log('【理财账户】');
    console.log('理财数据:', JSON.stringify(res.data.rows || [], null, 2));
    const earnTotal = (res.data.rows || []).reduce((sum, item) => sum + parseFloat(item.totalAmount || 0), 0);
    console.log('理财总计:', earnTotal, 'USDT\n');
  } catch (e) {
    console.error('理财账户获取失败:', e.message);
  }
  
  // 3. 测试合约账户
  try {
    const timestamp = Date.now();
    const query = `timestamp=${timestamp}`;
    const signature = crypto.createHmac('sha256', secretKey).update(query).digest('hex');
    
    const res = await axios.get('https://fapi.binance.com/fapi/v2/account', {
      headers: { 'X-MBX-APIKEY': apiKey },
      params: { timestamp, signature },
      timeout: 10000
    });
    
    console.log('【合约账户】');
    const assets = res.data.assets || [];
    assets.filter(a => parseFloat(a.walletBalance) > 0).forEach(a => {
      console.log(`${a.asset}:`);
      console.log('  walletBalance:', a.walletBalance);
      console.log('  unrealizedProfit:', a.unrealizedProfit);
      console.log('  marginBalance:', a.marginBalance);
      console.log('  availableBalance:', a.availableBalance);
    });
    const futuresTotal = assets.reduce((sum, a) => sum + parseFloat(a.walletBalance || 0), 0);
    console.log('合约总计 (walletBalance):', futuresTotal, 'USDT\n');
  } catch (e) {
    console.error('合约账户获取失败:', e.message);
  }
  
  process.exit(0);
}

testBinanceAPI().catch(e => {
  console.error(e);
  process.exit(1);
});
