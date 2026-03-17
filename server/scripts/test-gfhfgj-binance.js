// 测试 gfhfgj 的币安API返回的数据
const axios = require('axios');
const crypto = require('crypto');

async function testBinanceAPI() {
  // 从数据库获取 gfhfgj 的API配置
  const mongoose = require('mongoose');
  await mongoose.connect('mongodb://localhost:27017/crypto_contest');
  
  const { ApiConfig } = require('../models/index');
  const CryptoUtil = require('../utils/crypto');
  
  const userId = 'oj1Uz3f6etWyDAhyUYEGjUs_e578';
  const config = await ApiConfig.findOne({ userId, exchange: 'binance' });
  
  if (!config) {
    console.log('没有找到币安API配置');
    process.exit(0);
  }
  
  const apiKey = CryptoUtil.decrypt(config.apiKey);
  const secretKey = CryptoUtil.decrypt(config.secretKey);
  
  console.log('========== gfhfgj 币安API测试 ==========\n');
  
  let totalUSDT = 0;
  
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
    console.log('资产列表:');
    balances.forEach(b => {
      const amount = parseFloat(b.free) + parseFloat(b.locked);
      console.log(`  ${b.asset}: ${amount}`);
    });
    const spotUSDT = balances.find(b => b.asset === 'USDT');
    const spotTotal = spotUSDT ? parseFloat(spotUSDT.free) + parseFloat(spotUSDT.locked) : 0;
    console.log('现货USDT:', spotTotal);
    totalUSDT += spotTotal;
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
    
    console.log('\n【理财账户】');
    const rows = res.data.rows || [];
    if (rows.length > 0) {
      rows.forEach(item => {
        console.log(`  ${item.asset}: ${item.totalAmount}`);
      });
      const earnUSDT = rows.find(r => r.asset === 'USDT');
      const earnTotal = earnUSDT ? parseFloat(earnUSDT.totalAmount) : 0;
      console.log('理财USDT:', earnTotal);
      totalUSDT += earnTotal;
    } else {
      console.log('  无理财资产');
    }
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
    
    console.log('\n【合约账户】');
    const assets = res.data.assets || [];
    const usdtAsset = assets.find(a => a.asset === 'USDT');
    if (usdtAsset) {
      console.log('USDT资产详情:');
      console.log('  walletBalance:', usdtAsset.walletBalance);
      console.log('  unrealizedProfit:', usdtAsset.unrealizedProfit);
      console.log('  marginBalance:', usdtAsset.marginBalance);
      console.log('  availableBalance:', usdtAsset.availableBalance);
      const marginBalance = parseFloat(usdtAsset.marginBalance || 0);
      console.log('合约USDT (marginBalance):', marginBalance);
      totalUSDT += marginBalance;
    } else {
      console.log('  无合约USDT资产');
    }
  } catch (e) {
    console.error('合约账户获取失败:', e.message);
  }
  
  console.log('\n========== 总计 ==========');
  console.log('总USDT:', totalUSDT);
  
  process.exit(0);
}

testBinanceAPI().catch(e => {
  console.error(e);
  process.exit(1);
});
