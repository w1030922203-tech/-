const axios = require('axios');
const crypto = require('crypto');

// 创建 axios 实例 - 让系统处理网络连接（VPN全局模式）
const createAxios = () => {
  return axios.create({
    timeout: 30000,
    // 不设置自定义agent，让Node.js使用系统默认网络连接
    // VPN全局模式下，系统会自动路由流量
  });
};

// 获取币安服务器时间（用于校准本地时间）
let serverTimeOffset = 0;
async function syncBinanceTime() {
  try {
    const res = await axios.get('https://api.binance.com/api/v3/time', { timeout: 5000 });
    const serverTime = res.data.serverTime;
    const localTime = Date.now();
    serverTimeOffset = serverTime - localTime;
    console.log('[Binance] 时间校准: 偏移', serverTimeOffset, 'ms');
  } catch (e) {
    console.error('[Binance] 时间校准失败:', e.message);
  }
}

// 获取校准后的时间戳
function getTimestamp() {
  return Date.now() + serverTimeOffset;
}

class ExchangeService {

  // 统一入口：获取各交易所余额
  async getBalances(exchange, apiKey, secretKey, passphrase = '') {
    switch (exchange) {
      case 'binance': return this.getBinanceBalances(apiKey, secretKey);
      case 'okx':     return this.getOKXBalances(apiKey, secretKey, passphrase);
      case 'huobi':   return this.getHuobiBalances(apiKey, secretKey);
      case 'gate':    return this.getGateBalances(apiKey, secretKey);
      default: throw new Error(`不支持的交易所: ${exchange}`);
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
    const result = [];
    const client = createAxios();
    
    // 先获取价格（带缓存）
    let priceMap = {};
    try {
      priceMap = await this._getBinancePrices(client);
    } catch (e) {
      console.error('[Binance] 获取价格失败:', e.message);
      // 如果价格获取失败，使用空价格表继续
    }

    // 并行获取现货、理财、合约数据
    const [spotData, earnData, futuresData] = await Promise.all([
      this._getBinanceSpot(client, apiKey, secretKey, priceMap).catch(e => {
        console.error('[Binance] 现货获取失败:', e.message);
        if (e.response) {
          console.error('[Binance] 错误详情:', e.response.status, e.response.data);
        }
        return [];
      }),
      this._getBinanceEarn(client, apiKey, secretKey, priceMap).catch(e => {
        console.error('[Binance] 理财获取失败:', e.message);
        if (e.response) {
          console.error('[Binance] 错误详情:', e.response.status, e.response.data);
        }
        return [];
      }),
      this._getBinanceFutures(client, apiKey, secretKey).catch(e => {
        console.error('[Binance] 合约获取失败:', e.message);
        if (e.response) {
          console.error('[Binance] 错误详情:', e.response.status, e.response.data);
        }
        return [];
      })
    ]);

    result.push(...spotData, ...earnData, ...futuresData);

    // 修正：合约账户只计算总权益条目，避免重复计算
    const totalValue = result.reduce((sum, r) => {
      // 合约账户：只计算 BALANCE 或 NONE 条目，不计算具体持仓条目
      if (r.account === 'futures' && r.side !== 'BALANCE' && r.side !== 'NONE') {
        return sum; // 跳过具体持仓条目
      }
      return sum + r.valueUSDT;
    }, 0);
    console.log('[Binance] 所有账户总价值:', totalValue, 'USDT, 条目数:', result.length);
    return result;
  }

  // 获取币安现货
  async _getBinanceSpot(client, apiKey, secretKey, priceMap) {
    const result = [];
    // 校准时间
    await syncBinanceTime();
    const timestamp = getTimestamp();
    const query = `timestamp=${timestamp}`;
    const signature = crypto.createHmac('sha256', secretKey).update(query).digest('hex');

    console.log('[Binance] 正在请求现货账户...');
    const res = await client.get('https://api.binance.com/api/v3/account', {
      headers: { 'X-MBX-APIKEY': apiKey },
      params: { timestamp, signature }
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
    const query = `timestamp=${timestamp}`;
    const signature = crypto.createHmac('sha256', secretKey).update(query).digest('hex');

    console.log('[Binance] 正在请求理财账户...');
    const res = await client.get('https://api.binance.com/sapi/v1/simple-earn/flexible/position', {
      headers: { 'X-MBX-APIKEY': apiKey },
      params: { timestamp, signature }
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
    const timestamp = getTimestamp();
    const query = `timestamp=${timestamp}`;
    const signature = crypto.createHmac('sha256', secretKey).update(query).digest('hex');

    console.log('[Binance] 正在请求合约账户...');
    
    // 并行获取账户信息和仓位列表（使用同一时间戳）
    const [accountRes, posRes] = await Promise.all([
      client.get('https://fapi.binance.com/fapi/v2/account', {
        headers: { 'X-MBX-APIKEY': apiKey },
        params: { timestamp, signature }
      }),
      (async () => {
        const sig2 = crypto.createHmac('sha256', secretKey).update(`timestamp=${timestamp}`).digest('hex');
        return client.get('https://fapi.binance.com/fapi/v2/positionRisk', {
          headers: { 'X-MBX-APIKEY': apiKey },
          params: { timestamp, signature: sig2 }
        });
      })()
    ]);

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

    console.log(`[Binance] 合约: ${positions.length}个仓位, 账户总权益=$${totalMarginBalance.toFixed(2)}`);
    return result;
  }

  async _getBinancePrices(client) {
    const res = await client.get('https://api.binance.com/api/v3/ticker/price');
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
    const timestamp = getTimestamp();

    // 合约账户转入转出
    try {
      const query = `incomeType=TRANSFER&startTime=${startTime}&limit=1000&timestamp=${timestamp}`;
      const signature = crypto.createHmac('sha256', secretKey).update(query).digest('hex');
      const res = await client.get('https://fapi.binance.com/fapi/v1/income', {
        headers: { 'X-MBX-APIKEY': apiKey },
        params: { incomeType: 'TRANSFER', startTime, limit: 1000, timestamp, signature }
      });
      for (const item of res.data || []) net += parseFloat(item.income || 0);
      console.log(`[NetDeposit] 币安合约转账净额: $${net.toFixed(2)}`);
    } catch (e) { console.error('[NetDeposit] 币安合约:', e.message); }

    // 现货充值
    try {
      const query = `startTime=${startTime}&timestamp=${timestamp}`;
      const signature = crypto.createHmac('sha256', secretKey).update(query).digest('hex');
      const res = await client.get('https://api.binance.com/sapi/v1/capital/deposit/hisrec', {
        headers: { 'X-MBX-APIKEY': apiKey },
        params: { startTime, timestamp, signature }
      });
      for (const item of res.data || []) {
        if (item.status === 1 && item.coin === 'USDT') net += parseFloat(item.amount || 0);
      }
    } catch (e) { console.error('[NetDeposit] 币安充值:', e.message); }

    // 现货提现
    try {
      const query = `startTime=${startTime}&timestamp=${timestamp}`;
      const signature = crypto.createHmac('sha256', secretKey).update(query).digest('hex');
      const res = await client.get('https://api.binance.com/sapi/v1/capital/withdraw/history', {
        headers: { 'X-MBX-APIKEY': apiKey },
        params: { startTime, timestamp, signature }
      });
      for (const item of res.data || []) {
        if (item.status === 6 && item.coin === 'USDT') net -= parseFloat(item.amount || 0);
      }
    } catch (e) { console.error('[NetDeposit] 币安提现:', e.message); }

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

module.exports = new ExchangeService();
