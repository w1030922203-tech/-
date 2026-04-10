require('dotenv').config();
const axios = require('axios');
const crypto = require('crypto');
const https = require('https');
const { HttpsProxyAgent } = require('https-proxy-agent');

const EXCHANGE_MAP = {
  'binance': 'b',
  'okx': 'o',
  'huobi': 'h',
  'gate': 'g'
};

const getPublicExchangeId = (exchange) => EXCHANGE_MAP[exchange] || exchange;

const getProxyUrl = () => process.env.HTTPS_PROXY || process.env.HTTP_PROXY || '';
const getBinanceBase = () => process.env.WORKER_PROXY || 'https://api.binance.com';
const getBinanceFapiBase = () => process.env.WORKER_PROXY || 'https://fapi.binance.com';

console.log('[ExchangeService] 初始化代理:', getProxyUrl() || '无');
console.log('[ExchangeService] Binance API:', getBinanceBase());

// 请求队列 - 解决SSH隧道单连接问题
class RequestQueue {
  constructor() {
    this.queue = [];
    this.processing = false;
    this.concurrency = 1;
    this.activeCount = 0;
  }
  
  async add(fn, name = 'request') {
    return new Promise((resolve, reject) => {
      this.queue.push({ fn, name, resolve, reject });
      this.process();
    });
  }
  
  async process() {
    if (this.processing || this.activeCount >= this.concurrency) return;
    if (this.queue.length === 0) return;
    
    this.processing = true;
    
    while (this.queue.length > 0 && this.activeCount < this.concurrency) {
      const { fn, name, resolve, reject } = this.queue.shift();
      this.activeCount++;
      
      (async () => {
        try {
          const result = await fn();
          resolve(result);
        } catch (e) {
          reject(e);
        } finally {
          this.activeCount--;
          if (this.queue.length > 0) {
            setTimeout(() => this.process(), 100);
          }
        }
      })();
    }
    
    this.processing = false;
  }
}

const requestQueue = new RequestQueue();

let globalProxyAgent = null;
let lastProxyCheck = 0;

function getProxyAgent() {
  const proxyUrl = getProxyUrl();
  const now = Date.now();
  
  if (!proxyUrl) return null;
  
  if (!globalProxyAgent || (now - lastProxyCheck) > 60000) {
    try {
      globalProxyAgent = new HttpsProxyAgent(proxyUrl, { 
        timeout: 60000,
        keepAlive: true
      });
      lastProxyCheck = now;
      console.log('[Proxy] 创建新代理连接:', proxyUrl);
    } catch (e) {
      console.error('[Proxy] 创建代理失败:', e.message);
      return null;
    }
  }
  return globalProxyAgent;
}

const createAxios = () => {
  const proxyAgent = getProxyAgent();
  const config = {
    timeout: 90000,
    httpsAgent: proxyAgent || new https.Agent({ 
      rejectUnauthorized: false, 
      keepAlive: true,
      timeout: 90000
    }),
    proxy: false
  };
  return axios.create(config);
};

async function retryRequest(fn, maxRetries = 3, delay = 2000) {
  for (let i = 0; i < maxRetries; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i === maxRetries - 1) throw e;
      console.log(`[Retry] 第${i + 1}次失败，${delay}ms后重试:`, e.message);
      await new Promise(r => setTimeout(r, delay));
      delay *= 1.5;
    }
  }
}

let proxyAvailable = true;
async function checkProxy() {
  const proxyUrl = getProxyUrl();
  if (!proxyUrl) return true;
  
  try {
    const config = {
      timeout: 5000,
      httpsAgent: new HttpsProxyAgent(proxyUrl, { timeout: 3000 }),
      proxy: false
    };
    await axios.get('https://api.binance.com/api/v3/time', config);
    proxyAvailable = true;
    return true;
  } catch (e) {
    console.error('[Proxy] 代理不可用:', e.message);
    proxyAvailable = false;
    return false;
  }
}

let serverTimeOffset = 0;
async function syncBinanceTime() {
  const proxyUrl = getProxyUrl();
  const binanceBase = getBinanceBase();
  
  if (proxyUrl) {
    try {
      const result = await retryRequest(async () => {
        const config = {
          timeout: 30000,
          httpsAgent: new HttpsProxyAgent(proxyUrl, { timeout: 30000 }),
          proxy: false
        };
        const res = await axios.get(`${binanceBase}/api/v3/time`, config);
        return res.data;
      }, 3, 1000);
      
      const serverTime = result.serverTime;
      const localTime = Date.now();
      serverTimeOffset = serverTime - localTime;
      proxyAvailable = true;
      console.log('[Binance] 时间校准(代理): 偏移', serverTimeOffset, 'ms');
      return;
    } catch (e) {
      console.error('[Binance] 代理连接失败:', e.message);
      proxyAvailable = false;
    }
  }
  
  try {
    const config = {
      timeout: 15000,
      httpsAgent: new https.Agent({ rejectUnauthorized: false })
    };
    const res = await axios.get('https://api.binance.com/api/v3/time', config);
    const serverTime = res.data.serverTime;
    const localTime = Date.now();
    serverTimeOffset = serverTime - localTime;
    console.log('[Binance] 时间校准(直连): 偏移', serverTimeOffset, 'ms');
  } catch (e) {
    console.error('[Binance] 时间校准失败:', e.message);
  }
}

// 获取校准后的时间戳
function getTimestamp() {
  return Date.now() + serverTimeOffset;
}

class ExchangeService {

  // 统一入口：获取各平台余额
  async getBalances(exchange, apiKey, secretKey, passphrase = '') {
    switch (exchange) {
      case 'binance': return this.getBinanceBalances(apiKey, secretKey);
      case 'okx':     return this.getOKXBalances(apiKey, secretKey, passphrase);
      case 'huobi':   return this.getHuobiBalances(apiKey, secretKey);
      case 'gate':    return this.getGateBalances(apiKey, secretKey);
      default: throw new Error(`不支持的平台: ${exchange}`);
    }
  }

  // 测试连接
  async testConnection(exchange, apiKey, secretKey, passphrase = '') {
    try {
      const balances = await this.getBalances(exchange, apiKey, secretKey, passphrase);
      return { success: true, message: `连接成功，获取到 ${balances.length} 个资产` };
    } catch (e) {
      return { success: false, message: e.response?.data?.msg || e.message };
    }
  }

  // ===== 币安 =====
  async getBinanceBalances(apiKey, secretKey) {
    return requestQueue.add(async () => {
      const result = [];
      const client = createAxios();
      
      // 先获取价格（带缓存）
      let priceMap = {};
      try {
        priceMap = await this._getBinancePrices(client);
      } catch (e) {
        console.error('[Binance] 获取价格失败:', e.message);
      }

      // 串行获取现货、合约数据（避免并发）
      let spotData = [];
      let futuresData = [];
      
      try {
        spotData = await this._getBinanceSpot(client, apiKey, secretKey, priceMap);
      } catch (e) {
        console.error('[Binance] 现货获取失败:', e.message);
      }
      
      try {
        futuresData = await this._getBinanceFutures(client, apiKey, secretKey);
      } catch (e) {
        console.error('[Binance] 合约获取失败:', e.message);
      }

      result.push(...spotData, ...futuresData);

      if (futuresData.totalUnrealizedProfit) {
        result.totalUnrealizedProfit = futuresData.totalUnrealizedProfit;
      }
      
      if (futuresData.totalRealizedPnl !== undefined) {
        result.totalRealizedPnl = futuresData.totalRealizedPnl;
      }

      const totalValue = result.reduce((sum, r) => {
        if (r.account === 'futures' && r.side !== 'BALANCE' && r.side !== 'NONE') {
          return sum;
        }
        return sum + r.valueUSDT;
      }, 0);
      console.log('[Binance] 所有账户总价值:', totalValue, 'USDT, 条目数:', result.length);
      return result;
    }, 'getBinanceBalances');
  }

  // 获取币安现货
  async _getBinanceSpot(client, apiKey, secretKey, priceMap) {
    const result = [];
    // 校准时间
    await syncBinanceTime();
    const timestamp = getTimestamp();
    const recvWindow = 60000;
    const query = `timestamp=${timestamp}&recvWindow=${recvWindow}`;
    const signature = crypto.createHmac('sha256', secretKey).update(query).digest('hex');

    console.log('[Binance] 正在请求现货账户...');
    const res = await client.get(`${getBinanceBase()}/api/v3/account`, {
      headers: { 'X-MBX-APIKEY': apiKey },
      params: { timestamp, recvWindow, signature }
    });

    let spotTotal = 0;
    for (const b of res.data.balances || []) {
      const amount = parseFloat(b.free) + parseFloat(b.locked);
      if (amount > 0) {
        const price = this._getPrice(b.asset, priceMap);
        const valueUSDT = amount * price;
        if (valueUSDT > 0.01) {
          result.push({ symbol: b.asset, amount, price, valueUSDT, account: 'spot' });
          spotTotal += valueUSDT;
        }
      }
    }
    console.log('[Binance] 现货账户总价值:', spotTotal, 'USDT');
    return result;
  }

  // 获取币安理财
  async _getBinanceEarn(client, apiKey, secretKey, priceMap) {
    const result = [];
    const timestamp = getTimestamp();
    const recvWindow = 60000;
    const query = `timestamp=${timestamp}&recvWindow=${recvWindow}`;
    const signature = crypto.createHmac('sha256', secretKey).update(query).digest('hex');

    console.log('[Binance] 正在请求理财账户...');
    const res = await client.get(`${getBinanceBase()}/sapi/v1/simple-earn/flexible/position`, {
      headers: { 'X-MBX-APIKEY': apiKey },
      params: { timestamp, recvWindow, signature }
    });

    let earnTotal = 0;
    for (const item of res.data.rows || []) {
      const amount = parseFloat(item.totalAmount);
      if (amount > 0) {
        const price = this._getPrice(item.asset, priceMap);
        const valueUSDT = amount * price;
        if (valueUSDT > 0.01) {
          result.push({ symbol: item.asset, amount, price, valueUSDT, account: 'earn' });
          earnTotal += valueUSDT;
        }
      }
    }
    console.log('[Binance] 理财账户总价值:', earnTotal, 'USDT');
    return result;
  }

  // 获取币安合约
  async _getBinanceFutures(client, apiKey, secretKey) {
    const result = [];
    
    // 先同步时间
    await syncBinanceTime();
    
    const timestamp = getTimestamp();
    const recvWindow = 60000;
    const query = `timestamp=${timestamp}&recvWindow=${recvWindow}`;
    const signature = crypto.createHmac('sha256', secretKey).update(query).digest('hex');

    console.log('[Binance] 正在请求合约账户...');
    
    // 串行获取账户信息和仓位列表（避免并发）
    let accountRes, posRes;
    
    try {
      accountRes = await client.get(`${getBinanceFapiBase()}/fapi/v2/account`, {
        headers: { 'X-MBX-APIKEY': apiKey },
        params: { timestamp, recvWindow, signature }
      });
    } catch (e) {
      console.error('[Binance] 合约账户信息获取失败:', e.message);
      return [];
    }
    
    try {
      const sig2 = crypto.createHmac('sha256', secretKey).update(`timestamp=${timestamp}&recvWindow=${recvWindow}`).digest('hex');
      posRes = await client.get(`${getBinanceFapiBase()}/fapi/v2/positionRisk`, {
        headers: { 'X-MBX-APIKEY': apiKey },
        params: { timestamp, recvWindow, signature: sig2 }
      });
    } catch (e) {
      console.error('[Binance] 合约仓位获取失败:', e.message);
      posRes = { data: [] };
    }

    const totalMarginBalance = parseFloat(accountRes.data.totalMarginBalance || 0);
    const totalUnrealizedProfit = parseFloat(accountRes.data.totalUnrealizedProfit || 0);
    const availableBalance = parseFloat(accountRes.data.availableBalance || 0);

    // 只取有持仓的（positionAmt != 0）
    const positions = (posRes.data || []).filter(p => parseFloat(p.positionAmt) !== 0);

    if (positions.length > 0) {
      // 有具体持仓，逐个推入
      for (const p of positions) {
        const positionAmt = parseFloat(p.positionAmt);
        const entryPrice = parseFloat(p.entryPrice);
        const markPrice = parseFloat(p.markPrice);
        const unrealizedProfit = parseFloat(p.unRealizedProfit);
        const notional = Math.abs(parseFloat(p.notional));
        const leverage = parseFloat(p.leverage || 1);
        const margin = notional / leverage;
        const side = positionAmt > 0 ? 'LONG' : 'SHORT';
        const roe = margin > 0 ? +((unrealizedProfit / margin) * 100).toFixed(2) : 0;

        result.push({
          symbol: p.symbol,
          account: 'futures',
          side,
          amount: Math.abs(positionAmt),
          entryPrice,
          markPrice,
          price: markPrice,
          leverage,
          margin: +margin.toFixed(4),
          unrealizedProfit: +unrealizedProfit.toFixed(4),
          roe,
          notional: +notional.toFixed(2),
          valueUSDT: +(margin + unrealizedProfit).toFixed(4),
          liquidationPrice: parseFloat(p.liquidationPrice || 0)
        });
      }
      // 添加合约账户总权益条目
      result.push({
        symbol: 'USDT',
        account: 'futures',
        side: 'BALANCE',
        amount: availableBalance,
        entryPrice: 0,
        markPrice: 1,
        price: 1,
        leverage: 1,
        margin: totalMarginBalance,
        unrealizedProfit: totalUnrealizedProfit,
        roe: 0,
        notional: totalMarginBalance,
        valueUSDT: totalMarginBalance,
        liquidationPrice: 0
      });
    } else if (totalMarginBalance > 0) {
      // 无持仓但有余额
      result.push({
        symbol: 'USDT',
        account: 'futures',
        side: 'NONE',
        amount: totalMarginBalance,
        entryPrice: 0,
        markPrice: 1,
        price: 1,
        leverage: 1,
        margin: totalMarginBalance,
        unrealizedProfit: 0,
        roe: 0,
        notional: totalMarginBalance,
        valueUSDT: totalMarginBalance,
        liquidationPrice: 0
      });
    }

    console.log(`[Binance] 合约: ${positions.length}个仓位, 账户总权益=$${totalMarginBalance.toFixed(2)}, 未实现盈亏=$${totalUnrealizedProfit.toFixed(2)}`);
    // 在结果中添加总未实现盈亏信息（用于收益率计算验证）
    result.totalUnrealizedProfit = totalUnrealizedProfit;
    
    // 获取累计已实现盈亏
    try {
      const incomeQuery = `timestamp=${timestamp}&recvWindow=${recvWindow}&incomeType=REALIZED_PNL`;
      const incomeSignature = crypto.createHmac('sha256', secretKey).update(incomeQuery).digest('hex');
      const incomeRes = await client.get(`${getBinanceFapiBase()}/fapi/v1/income`, {
        headers: { 'X-MBX-APIKEY': apiKey },
        params: { timestamp, recvWindow, incomeType: 'REALIZED_PNL', signature: incomeSignature }
      });
      let totalRealizedPnl = 0;
      for (const item of incomeRes.data || []) {
        totalRealizedPnl += parseFloat(item.income || 0);
      }
      result.totalRealizedPnl = totalRealizedPnl;
      console.log(`[Binance] 累计已实现盈亏: $${totalRealizedPnl.toFixed(2)}`);
    } catch (e) {
      console.error('[Binance] 获取已实现盈亏失败:', e.message);
    }
    
    return result;
  }

  async _getBinancePrices(client) {
    const res = await client.get(`${getBinanceBase()}/api/v3/ticker/price`);
    const map = { USDT: 1, BUSD: 1, USDC: 1 };
    for (const item of res.data) {
      if (item.symbol.endsWith('USDT')) {
        map[item.symbol.replace('USDT', '')] = parseFloat(item.price);
      }
    }
    return map;
  }

  _getPrice(symbol, priceMap) {
    if (['USDT', 'BUSD', 'USDC'].includes(symbol)) return 1;
    return priceMap[symbol] || 0;
  }

  // ===== 欧意 OKX =====
  async getOKXBalances(apiKey, secretKey, passphrase) {
    console.log('[OKX] 开始获取余额...');
    const client = createAxios();
    const timestamp = new Date().toISOString();
    const method = 'GET';
    const path = '/api/v5/account/balance';
    const sign = crypto
      .createHmac('sha256', secretKey)
      .update(timestamp + method + path)
      .digest('base64');

    console.log('[OKX] API Key:', apiKey.substring(0, 8) + '...');
    console.log('[OKX] Timestamp:', timestamp);
    
    try {
      const res = await client.get('https://www.okx.com' + path, {
        headers: {
          'OK-ACCESS-KEY': apiKey,
          'OK-ACCESS-SIGN': sign,
          'OK-ACCESS-TIMESTAMP': timestamp,
          'OK-ACCESS-PASSPHRASE': passphrase
        }
      });

      console.log('[OKX] 响应状态:', res.status);
      console.log('[OKX] 响应数据:', JSON.stringify(res.data).substring(0, 500));
      
      const details = res.data.data?.[0]?.details || [];
      console.log('[OKX] 获取到', details.length, '个币种');
      
      // 获取OKX价格
      const priceMap = await this._getOKXPrices(client);
      
      const balances = details.map(d => {
        const amount = parseFloat(d.cashBal);
        const symbol = d.ccy;
        // 优先使用API返回的usdVal，如果没有则使用价格计算
        let valueUSDT = parseFloat(d.usdVal);
        if (!valueUSDT || valueUSDT === 0) {
          const price = priceMap[symbol] || 0;
          valueUSDT = amount * price;
        }
        return {
          symbol: symbol,
          amount: amount,
          price: valueUSDT / (amount || 1),
          valueUSDT: valueUSDT
        };
      }).filter(b => b.valueUSDT > 0.01);
      
      console.log('[OKX] 过滤后余额:', balances.length, '个，总价值:', balances.reduce((sum, b) => sum + b.valueUSDT, 0), 'USDT');
      return balances;
    } catch (error) {
      console.error('[OKX] 获取余额失败:', error.message);
      if (error.response) {
        console.error('[OKX] 错误状态:', error.response.status);
        console.error('[OKX] 错误数据:', error.response.data);
      }
      throw error;
    }
  }
  
  // 获取OKX价格
  async _getOKXPrices(client) {
    try {
      const res = await client.get('https://www.okx.com/api/v5/market/tickers?instType=SPOT');
      const priceMap = {};
      for (const ticker of res.data.data || []) {
        const instId = ticker.instId; // 格式: BTC-USDT
        const [base, quote] = instId.split('-');
        if (quote === 'USDT') {
          priceMap[base] = parseFloat(ticker.last);
        }
      }
      // USDT对USDT价格为1
      priceMap['USDT'] = 1;
      console.log('[OKX] 获取到', Object.keys(priceMap).length, '个价格');
      return priceMap;
    } catch (e) {
      console.error('[OKX] 获取价格失败:', e.message);
      return { USDT: 1 };
    }
  }

  // ===== 火币 =====
  async getHuobiBalances(apiKey, secretKey) {
    const client = createAxios();
    const accountId = await this._getHuobiAccountId(client, apiKey, secretKey);
    const ts = new Date().toISOString().split('.')[0];
    const method = 'GET';
    const host = 'api.huobi.pro';
    const path = `/v1/account/accounts/${accountId}/balance`;

    const params = {
      AccessKeyId: apiKey,
      SignatureMethod: 'HmacSHA256',
      SignatureVersion: '2',
      Timestamp: ts
    };

    const sortedParams = Object.keys(params).sort()
      .map(k => `${k}=${encodeURIComponent(params[k])}`).join('&');
    const payload = `${method}\n${host}\n${path}\n${sortedParams}`;
    const sign = crypto.createHmac('sha256', secretKey).update(payload).digest('base64');
    params.Signature = sign;

    const res = await client.get(`https://${host}${path}`, { params });

    const priceMap = await this._getHuobiPrices(client);
    const balanceList = res.data.data?.list || [];

    const map = {};
    for (const item of balanceList) {
      if (!map[item.currency]) map[item.currency] = 0;
      map[item.currency] += parseFloat(item.balance);
    }

    return Object.entries(map).map(([symbol, amount]) => {
      const key = symbol.toUpperCase();
      const price = ['USDT', 'USDC', 'HUSD'].includes(key) ? 1 : (priceMap[key] || 0);
      return { symbol: key, amount, price, valueUSDT: amount * price };
    }).filter(b => b.valueUSDT > 0.01);
  }

  async _getHuobiAccountId(client, apiKey, secretKey) {
    const ts = new Date().toISOString().split('.')[0];
    const params = {
      AccessKeyId: apiKey,
      SignatureMethod: 'HmacSHA256',
      SignatureVersion: '2',
      Timestamp: ts
    };
    const sorted = Object.keys(params).sort()
      .map(k => `${k}=${encodeURIComponent(params[k])}`).join('&');
    const payload = `GET\napi.huobi.pro\n/v1/account/accounts\n${sorted}`;
    params.Signature = crypto.createHmac('sha256', secretKey).update(payload).digest('base64');

    const res = await client.get('https://api.huobi.pro/v1/account/accounts', { params });
    const spot = res.data.data?.find(a => a.type === 'spot');
    return spot?.id;
  }

  async _getHuobiPrices(client) {
    const res = await client.get('https://api.huobi.pro/market/tickers');
    const map = {};
    for (const item of res.data.data || []) {
      if (item.symbol.endsWith('usdt')) {
        map[item.symbol.replace('usdt', '').toUpperCase()] = item.close;
      }
    }
    return map;
  }

  // ===== Gate.io =====
  async getGateBalances(apiKey, secretKey) {
    const client = createAxios();
    const ts = Math.floor(Date.now() / 1000).toString();
    const method = 'GET';
    const url = '/api/v4/spot/accounts';
    const body = '';
    const bodyHash = crypto.createHash('sha512').update(body).digest('hex');
    const signStr = `${method}\n${url}\n\n${bodyHash}\n${ts}`;
    const sign = crypto.createHmac('sha512', secretKey).update(signStr).digest('hex');

    const res = await client.get('https://api.gateio.ws' + url, {
      headers: {
        'KEY': apiKey,
        'SIGN': sign,
        'Timestamp': ts
      }
    });

    const priceMap = await this._getGatePrices(client);
    return (res.data || []).map(item => {
      const amount = parseFloat(item.available) + parseFloat(item.locked);
      const sym = item.currency.toUpperCase();
      const price = ['USDT', 'USDC'].includes(sym) ? 1 : (priceMap[sym] || 0);
      return { symbol: sym, amount, price, valueUSDT: amount * price };
    }).filter(b => b.valueUSDT > 0.01);
  }

  async _getGatePrices(client) {
    const res = await client.get('https://api.gateio.ws/api/v4/spot/tickers');
    const map = {};
    for (const item of res.data || []) {
      if (item.currency_pair.endsWith('_USDT')) {
        map[item.currency_pair.replace('_USDT', '')] = parseFloat(item.last);
      }
    }
    return map;
  }

  // ─── 获取净充值金额（充入为正，提出为负），单位 USDT ────────────
  async getNetDeposit(exchange, apiKey, secretKey, passphrase = '', since = 0) {
    try {
      switch (exchange) {
        case 'binance': return await this._getBinanceNetDeposit(apiKey, secretKey, since);
        case 'okx': return await this._getOKXNetDeposit(apiKey, secretKey, passphrase, since);
        default: return 0;
      }
    } catch (e) {
      console.error(`[NetDeposit] ${exchange} 失败:`, e.message);
      return 0;
    }
  }

  async _getBinanceNetDeposit(apiKey, secretKey, since) {
    const client = createAxios();
    let net = 0;
    const startTime = since || (Date.now() - 90 * 24 * 3600 * 1000);

    // 先同步时间
    await syncBinanceTime();

    // 现货充值（外部充值）
    try {
      const timestamp = getTimestamp();
      const recvWindow = 60000;
      const query = `startTime=${startTime}&timestamp=${timestamp}&recvWindow=${recvWindow}`;
      const signature = crypto.createHmac('sha256', secretKey).update(query).digest('hex');
      const res = await client.get(`${getBinanceBase()}/sapi/v1/capital/deposit/hisrec`, {
        headers: { 'X-MBX-APIKEY': apiKey },
        params: { startTime, timestamp, recvWindow, signature }
      });
      let depositCount = 0;
      for (const item of res.data || []) {
        if (item.status === 1 && item.coin === 'USDT') {
          const amount = parseFloat(item.amount || 0);
          net += amount;
          depositCount++;
          console.log(`[NetDeposit] 充值记录 #${depositCount}: ${amount.toFixed(2)} USDT, 时间: ${new Date(item.insertTime).toISOString()}`);
        }
      }
      console.log(`[NetDeposit] 币安充值总计: $${net.toFixed(2)}, 记录数: ${depositCount}`);
    } catch (e) { console.error('[NetDeposit] 币安充值:', e.message); }

    // 现货提现（外部提现）
    try {
      const timestamp = getTimestamp();
      const recvWindow = 60000;
      const query = `startTime=${startTime}&timestamp=${timestamp}&recvWindow=${recvWindow}`;
      const signature = crypto.createHmac('sha256', secretKey).update(query).digest('hex');
      const res = await client.get(`${getBinanceBase()}/sapi/v1/capital/withdraw/history`, {
        headers: { 'X-MBX-APIKEY': apiKey },
        params: { startTime, timestamp, recvWindow, signature }
      });
      let withdrawTotal = 0;
      let withdrawCount = 0;
      for (const item of res.data || []) {
        if (item.status === 6 && item.coin === 'USDT') {
          const amount = parseFloat(item.amount || 0);
          net -= amount;
          withdrawTotal += amount;
          withdrawCount++;
          console.log(`[NetDeposit] 提现记录 #${withdrawCount}: ${amount.toFixed(2)} USDT`);
        }
      }
      console.log(`[NetDeposit] 币安提现总计: $${withdrawTotal.toFixed(2)}, 记录数: ${withdrawCount}`);
    } catch (e) { 
      console.error('[NetDeposit] 币安提现:', e.message);
    }

    // 注意：理财账户转入/转出是内部资金转移，不计入净充值
    // 合约与资金账户之间的转账也是内部转账，不计入净充值
    // 只计算外部充值和提现

    console.log(`[NetDeposit] 币安净充值: $${net.toFixed(2)}`);
    return net;
  }

  async _getOKXNetDeposit(apiKey, secretKey, passphrase, since) {
    const client = createAxios();
    let net = 0;
    const makeSign = (path) => {
      const ts = new Date().toISOString();
      return { ts, sign: crypto.createHmac('sha256', secretKey).update(ts + 'GET' + path).digest('base64') };
    };

    // 充值
    try {
      const { ts, sign } = makeSign('/api/v5/asset/deposit-history');
      const res = await client.get('https://www.okx.com/api/v5/asset/deposit-history', {
        headers: { 'OK-ACCESS-KEY': apiKey, 'OK-ACCESS-SIGN': sign, 'OK-ACCESS-TIMESTAMP': ts, 'OK-ACCESS-PASSPHRASE': passphrase },
        params: { ccy: 'USDT' }
      });
      for (const item of res.data?.data || []) {
        if (item.state === '2' && new Date(parseInt(item.ts)).getTime() >= since)
          net += parseFloat(item.amt || 0);
      }
    } catch (e) { }

    // 提现
    try {
      const { ts, sign } = makeSign('/api/v5/asset/withdrawal-history');
      const res = await client.get('https://www.okx.com/api/v5/asset/withdrawal-history', {
        headers: { 'OK-ACCESS-KEY': apiKey, 'OK-ACCESS-SIGN': sign, 'OK-ACCESS-TIMESTAMP': ts, 'OK-ACCESS-PASSPHRASE': passphrase },
        params: { ccy: 'USDT' }
      });
      for (const item of res.data?.data || []) {
        if (item.state === '2' && new Date(parseInt(item.ts)).getTime() >= since)
          net -= parseFloat(item.amt || 0);
      }
    } catch (e) { }

    return net;
  }
}

const service = new ExchangeService();
service.getPublicExchangeId = getPublicExchangeId;
module.exports = service;
