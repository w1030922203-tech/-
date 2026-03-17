const axios = require('axios');

async function testBinance() {
  console.log('测试 Binance API 连接...\n');
  
  try {
    // 测试公共API（不需要密钥）
    console.log('1. 测试 Binance 服务器时间...');
    const timeRes = await axios.get('https://api.binance.com/api/v3/time', { timeout: 10000 });
    console.log('✓ 服务器时间:', new Date(timeRes.data.serverTime).toLocaleString());
    
    console.log('\n2. 测试 Binance 现货价格...');
    const priceRes = await axios.get('https://api.binance.com/api/v3/ticker/price?symbol=BTCUSDT', { timeout: 10000 });
    console.log('✓ BTC价格:', priceRes.data.price);
    
    console.log('\n3. 测试 Binance 合约API...');
    const futuresRes = await axios.get('https://fapi.binance.com/fapi/v1/premiumIndex?symbol=BTCUSDT', { timeout: 10000 });
    console.log('✓ 合约标记价格:', futuresRes.data.markPrice);
    
    console.log('\n✓ 所有测试通过！Binance API 可以正常访问');
  } catch (e) {
    console.log('\n✗ 连接失败:', e.message);
    if (e.code === 'ECONNREFUSED') {
      console.log('  连接被拒绝，请检查VPN是否正常');
    } else if (e.code === 'ETIMEDOUT') {
      console.log('  连接超时，请检查VPN是否正常');
    } else if (e.response) {
      console.log('  状态码:', e.response.status);
      console.log('  响应:', e.response.data);
    }
  }
}

testBinance();
