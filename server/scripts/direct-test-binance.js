// 直接测试币安API，不通过数据库
const axios = require('axios');
const crypto = require('crypto');

// 从环境变量或配置文件读取（这里需要手动填入测试）
const apiKey = process.env.BINANCE_API_KEY || '';
const secretKey = process.env.BINANCE_SECRET_KEY || '';

async function testBinanceDirectly() {
  if (!apiKey || !secretKey) {
    console.log('请设置 BINANCE_API_KEY 和 BINANCE_SECRET_KEY 环境变量');
    console.log('或者直接在代码中填入API密钥进行测试');
    process.exit(1);
  }

  console.log('========== 直接测试币安API ==========\n');

  try {
    // 测试合约账户
    const timestamp = Date.now();
    const query = `timestamp=${timestamp}`;
    const signature = crypto.createHmac('sha256', secretKey).update(query).digest('hex');

    console.log('正在请求合约账户...');
    const res = await axios.get('https://fapi.binance.com/fapi/v2/account', {
      headers: { 'X-MBX-APIKEY': apiKey },
      params: { timestamp, signature },
      timeout: 10000
    });

    console.log('API返回数据:');
    console.log('  totalMarginBalance:', res.data.totalMarginBalance);
    console.log('  totalUnrealizedProfit:', res.data.totalUnrealizedProfit);
    console.log('  totalWalletBalance:', res.data.totalWalletBalance);
    console.log('  availableBalance:', res.data.availableBalance);
    
    console.log('\nUSDT资产详情:');
    const usdtAsset = res.data.assets?.find(a => a.asset === 'USDT');
    if (usdtAsset) {
      console.log('  walletBalance:', usdtAsset.walletBalance);
      console.log('  unrealizedProfit:', usdtAsset.unrealizedProfit);
      console.log('  marginBalance:', usdtAsset.marginBalance);
      console.log('  availableBalance:', usdtAsset.availableBalance);
    }

  } catch (e) {
    console.error('API请求失败:', e.message);
    if (e.response) {
      console.error('错误详情:', e.response.data);
    }
  }

  process.exit(0);
}

testBinanceDirectly();
