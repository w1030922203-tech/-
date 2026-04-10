const ProxyChain = require('proxy-chain');
const axios = require('axios');

// 免费代理池
let proxyPool = [];
let currentProxyIndex = 0;
let lastUpdate = 0;

// 代理缓存时间（5 分钟）
const CACHE_TIME = 5 * 60 * 1000;

// 获取免费代理列表
async function fetchProxies() {
  try {
    console.log('[Proxy] 正在获取免费代理...');
    
    // 使用 free-proxy 包获取代理
    const freeProxies = await getFreeProxies();
    
    // 添加其他来源
    const otherSources = [
      'https://api.proxyscrape.com/v2/?request=get&protocol=http&timeout=10000&country=all&ssl=all&anonymity=all',
      'https://www.proxy-list.download/api/v1/get?type=http'
    ];
    
    for (const url of otherSources) {
      try {
        const res = await axios.get(url, { timeout: 5000 });
        const lines = res.data.split('\n');
        for (const line of lines) {
          const [ip, port] = line.trim().split(':');
          if (ip && port && !isNaN(port)) {
            freeProxies.push({ ip, port: parseInt(port) });
          }
        }
      } catch (e) {
        // 忽略错误
      }
    }
    
    console.log(`[Proxy] 获取到 ${freeProxies.length} 个代理`);
    return freeProxies;
  } catch (e) {
    console.error('[Proxy] 获取代理失败:', e.message);
    return [];
  }
}

// 使用 free-proxy 包
async function getFreeProxies() {
  try {
    const freeProxy = require('free-proxy');
    const proxies = await freeProxy({ count: 50, secure: true, country: [] });
    return proxies.map(p => ({ ip: p.ip, port: p.port }));
  } catch (e) {
    console.error('[Proxy] free-proxy 失败:', e.message);
    return [];
  }
}

// 测试代理是否可用
async function testProxy(proxy) {
  const proxyUrl = `http://${proxy.ip}:${proxy.port}`;
  
  try {
    const tunnel = await ProxyChain.anonymizeProxy({
      url: proxyUrl,
      port: 0 // 随机端口
    });
    
    const res = await axios.get('https://api.binance.com/api/v3/time', {
      httpAgent: tunnel,
      timeout: 10000
    });
    
    await tunnel.close();
    
    if (res.data && res.data.serverTime) {
      return true;
    }
  } catch (e) {
    return false;
  }
  
  return false;
}

// 更新代理池
async function updateProxyPool() {
  const now = Date.now();
  if (now - lastUpdate < CACHE_TIME && proxyPool.length > 0) {
    return;
  }
  
  const proxies = await fetchProxies();
  proxyPool = [];
  
  // 测试前 20 个代理
  const toTest = proxies.slice(0, 20);
  const testPromises = toTest.map(async (proxy) => {
    const isWorking = await testProxy(proxy);
    if (isWorking) {
      proxyPool.push(proxy);
      console.log(`[Proxy] 可用：${proxy.ip}:${proxy.port}`);
    }
  });
  
  await Promise.all(testPromises);
  lastUpdate = now;
  
  console.log(`[Proxy] 代理池更新完成，可用代理：${proxyPool.length}`);
}

// 获取下一个可用代理
function getNextProxy() {
  if (proxyPool.length === 0) {
    return null;
  }
  
  const proxy = proxyPool[currentProxyIndex];
  currentProxyIndex = (currentProxyIndex + 1) % proxyPool.length;
  
  return `http://${proxy.ip}:${proxy.port}`;
}

// 初始化代理池
async function initProxyPool() {
  await updateProxyPool();
  
  // 每 10 分钟更新一次
  setInterval(updateProxyPool, 10 * 60 * 1000);
}

module.exports = {
  initProxyPool,
  getNextProxy,
  updateProxyPool
};
