const axios = require('axios');

async function testRankingApi() {
  try {
    console.log('测试排行榜API...\n');
    
    // 测试 /ranking/list 接口
    console.log('1. 测试 /ranking/list (月榜):');
    const listRes = await axios.get('http://localhost:3000/api/ranking/list?period=month');
    console.log('   总记录数:', listRes.data.total);
    console.log('   列表数据:');
    for (const item of listRes.data.list || []) {
      console.log(`   - ${item.nickname}: ${item.totalAssets} USDT, ${item.rate}%`);
    }
    
    // 测试 /ranking/my-stats 接口
    console.log('\n2. 测试 /ranking/my-stats:');
    const statsRes = await axios.get('http://localhost:3000/api/ranking/my-stats', {
      headers: { 'Authorization': 'Bearer test' }
    });
    console.log('   我的状态数据:', statsRes.data);
    
    // 测试 /ranking/top3 接口
    console.log('\n3. 测试 /ranking/top3:');
    const top3Res = await axios.get('http://localhost:3000/api/ranking/top3');
    console.log('   Top3数据:', top3Res.data);
    
  } catch (e) {
    console.log('API调用失败:', e.message);
    if (e.response) {
      console.log('状态码:', e.response.status);
      console.log('响应:', e.response.data);
    }
  }
}

testRankingApi();
