const axios = require('axios');
const https = require('https');
const { HttpsProxyAgent } = require('https-proxy-agent');
const dayjs = require('dayjs');

const getProxyUrl = () => process.env.HTTPS_PROXY || process.env.HTTPS_PROXY || '';

const createAxios = () => {
  const proxyUrl = getProxyUrl();
  const proxyAgent = proxyUrl ? new HttpsProxyAgent(proxyUrl, { timeout: 60000, keepAlive: true }) : null;
  return axios.create({
    timeout: 30000,
    httpsAgent: proxyAgent || new https.Agent({ rejectUnauthorized: false, keepAlive: true }),
    proxy: false
  });
};

class KlineCacheManager {
  constructor() {
    this.cache = new Map();
    this.pendingRequests = new Map();
    this.cacheDuration = 60 * 1000;
  }

  getKey(symbol, interval, limit, exchange) {
    return `${exchange}_${symbol}_${interval}_${limit}`;
  }

  async getKlines(symbol, interval, limit, exchange, fetcher) {
    const key = this.getKey(symbol, interval, limit, exchange);
    const now = Date.now();
    
    const cached = this.cache.get(key);
    if (cached && now - cached.time < this.cacheDuration) {
      return cached.data;
    }
    
    if (this.pendingRequests.has(key)) {
      return this.pendingRequests.get(key);
    }
    
    const promise = fetcher().then(data => {
      this.cache.set(key, { data, time: Date.now() });
      this.pendingRequests.delete(key);
      return data;
    }).catch(err => {
      this.pendingRequests.delete(key);
      throw err;
    });
    
    this.pendingRequests.set(key, promise);
    return promise;
  }

  clear() {
    this.cache.clear();
    this.pendingRequests.clear();
  }
}

const klineCache = new KlineCacheManager();

class PositionLockManager {
  constructor() {
    this.locks = new Map();
    this.lockDuration = 10 * 60 * 1000;
  }

  tryLock(symbol, direction, strategyName) {
    const key = `${symbol}_${direction}`;
    const now = Date.now();
    const existingLock = this.locks.get(key);
    
    if (existingLock && now - existingLock.time < this.lockDuration) {
      return { locked: true, by: existingLock.strategy };
    }
    
    this.locks.set(key, { time: now, strategy: strategyName });
    return { locked: false };
  }

  release(symbol, direction) {
    const key = `${symbol}_${direction}`;
    this.locks.delete(key);
  }

  isLocked(symbol, direction) {
    const key = `${symbol}_${direction}`;
    const existingLock = this.locks.get(key);
    if (!existingLock) return false;
    return Date.now() - existingLock.time < this.lockDuration;
  }
}

const positionLockManager = new PositionLockManager();

class AdvancedStrategy {
  constructor(name, initialCapital = 10000, config = {}) {
    this.name = name;
    this.initialCapital = initialCapital;
    this.capital = initialCapital;
    this.positions = new Map();
    this.tradeHistory = [];
    this.maxDrawdown = 0;
    this.peakCapital = initialCapital;
    this.stopLossPercent = config.stopLossPercent || 0.05;
    this.takeProfitPercent = config.takeProfitPercent || 0.15;
    this.maxPositions = config.maxPositions || 3;
    this.positionSizePercent = config.positionSizePercent || 0.25;
    this.minSignalStrength = config.minSignalStrength || 0.6;
    this.riskPerTrade = config.riskPerTrade || 0.02;
    this.signals = [];
    this.marketData = new Map();
    this.makerFee = 0.0002;
    this.takerFee = 0.0004;
    this.totalFees = 0;
    this.totalFundingFees = 0;
    this.lastFundingTime = 0;
    this.preferredSymbols = config.preferredSymbols || ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'DOGEUSDT'];
    this.biasFactor = config.biasFactor || 0;
    this.randomSeed = config.randomSeed || 0;
    this.preferredLeverage = config.preferredLeverage || 10;
    this.coinPreference = config.coinPreference || 'mixed';
    this.exchange = config.exchange || 'binance';
    this.maxLeverageMap = {
      binance: { BTCUSDT: 125, ETHUSDT: 100, SOLUSDT: 75, BNBUSDT: 75, DOGEUSDT: 75, XRPUSDT: 75, ADAUSDT: 75, default: 50 },
      okx: { BTCUSDT: 125, ETHUSDT: 100, SOLUSDT: 75, BNBUSDT: 50, DOGEUSDT: 50, XRPUSDT: 50, ADAUSDT: 50, default: 50 },
      huobi: { BTCUSDT: 125, ETHUSDT: 100, SOLUSDT: 75, BNBUSDT: 50, DOGEUSDT: 50, XRPUSDT: 50, ADAUSDT: 50, default: 50 },
      gate: { BTCUSDT: 100, ETHUSDT: 75, SOLUSDT: 50, BNBUSDT: 50, DOGEUSDT: 50, XRPUSDT: 50, ADAUSDT: 50, default: 50 },
      bybit: { BTCUSDT: 100, ETHUSDT: 100, SOLUSDT: 75, BNBUSDT: 50, DOGEUSDT: 50, XRPUSDT: 50, ADAUSDT: 50, default: 50 }
    };
  }

  getMaxLeverage(symbol) {
    const exchangeLimits = this.maxLeverageMap[this.exchange] || this.maxLeverageMap.binance;
    return exchangeLimits[symbol] || exchangeLimits.default;
  }

  async getKlines(symbol, interval = '1h', limit = 200, retryCount = 0) {
    return klineCache.getKlines(symbol, interval, limit, this.exchange, async () => {
      const client = createAxios();
      try {
        let url, params;
        
        if (this.exchange === 'okx') {
          const barMap = { '1m': '1m', '5m': '5m', '15m': '15m', '1h': '1H', '4h': '4H', '1d': '1D' };
          url = 'https://www.okx.com/api/v5/market/candles';
          params = { instId: symbol.replace('USDT', '-USDT-SWAP'), bar: barMap[interval] || '1H', limit };
          const res = await client.get(url, { params });
          return res.data.data?.map(k => ({
            time: parseInt(k[0]),
            open: parseFloat(k[1]),
            high: parseFloat(k[2]),
            low: parseFloat(k[3]),
            close: parseFloat(k[4]),
            volume: parseFloat(k[5]),
            quoteVolume: parseFloat(k[5]) * parseFloat(k[4]),
            trades: 0
          })).reverse() || [];
        } else if (this.exchange === 'huobi') {
          const periodMap = { '1m': '1min', '5m': '5min', '15m': '15min', '1h': '60min', '4h': '4hour', '1d': '1day' };
          url = 'https://api.hbdm.com/linear-swap-ex/market/history/kline';
          params = { contract_code: symbol.replace('USDT', '-USDT'), period: periodMap[interval] || '60min', size: Math.min(limit, 200) };
          const res = await client.get(url, { params });
          return res.data.data?.map(k => ({
            time: k.id * 1000,
            open: parseFloat(k.open),
            high: parseFloat(k.high),
            low: parseFloat(k.low),
            close: parseFloat(k.close),
            volume: parseFloat(k.vol),
            quoteVolume: parseFloat(k.amount),
            trades: 0
          })) || [];
        } else if (this.exchange === 'bybit') {
          const intervalMap = { '1m': '1', '5m': '5', '15m': '15', '1h': '60', '4h': '240', '1d': 'D' };
          url = 'https://api.bybit.com/v5/market/kline';
          params = { category: 'linear', symbol, interval: intervalMap[interval] || '60', limit };
          const res = await client.get(url, { params });
          return res.data.result?.list?.map(k => ({
            time: parseInt(k[0]),
            open: parseFloat(k[1]),
            high: parseFloat(k[2]),
            low: parseFloat(k[3]),
            close: parseFloat(k[4]),
            volume: parseFloat(k[5]),
            quoteVolume: parseFloat(k[5]) * parseFloat(k[4]),
            trades: 0
          })).reverse() || [];
        } else if (this.exchange === 'gate') {
          const intervalStr = { '1m': '10s', '5m': '5m', '15m': '15m', '1h': '1h', '4h': '4h', '1d': '1d' };
          url = 'https://api.gateio.ws/api/v4/futures/usdt/candlesticks';
          params = { contract: symbol.replace('USDT', '_USDT'), interval: intervalStr[interval] || '1h', limit };
          const res = await client.get(url, { params });
          return res.data?.map(k => ({
            time: k.t * 1000,
            open: parseFloat(k.o),
            high: parseFloat(k.h),
            low: parseFloat(k.l),
            close: parseFloat(k.c),
            volume: parseFloat(k.v),
            quoteVolume: parseFloat(k.sum),
            trades: 0
          })) || [];
        } else {
          url = 'https://fapi.binance.com/fapi/v1/klines';
          params = { symbol, interval, limit };
          const res = await client.get(url, { params });
          return res.data.map(k => ({
            time: k[0],
            open: parseFloat(k[1]),
            high: parseFloat(k[2]),
            low: parseFloat(k[3]),
            close: parseFloat(k[4]),
            volume: parseFloat(k[5]),
            quoteVolume: parseFloat(k[7]),
            trades: parseInt(k[8])
          }));
        }
      } catch (e) {
        console.error(`[${this.name}] 获取K线失败 (${this.exchange}):`, e.message);
        return [];
      }
    });
  }

  async getFundingRate(symbol) {
    const client = createAxios();
    try {
      const res = await client.get('https://fapi.binance.com/fapi/v1/fundingRate', {
        params: { symbol, limit: 1 }
      });
      return parseFloat(res.data[0]?.fundingRate || 0);
    } catch (e) {
      return 0;
    }
  }

  async getOpenInterest(symbol) {
    const client = createAxios();
    try {
      const res = await client.get('https://fapi.binance.com/fapi/v1/openInterest', {
        params: { symbol }
      });
      return parseFloat(res.data.openInterest || 0);
    } catch (e) {
      return 0;
    }
  }

  async getLongShortRatio(symbol) {
    const client = createAxios();
    try {
      const res = await client.get('https://fapi.binance.com/fapi/v1/globalLongShortAccountRatio', {
        params: { symbol, period: '1h', limit: 1 }
      });
      return parseFloat(res.data[0]?.longShortRatio || 1);
    } catch (e) {
      return 1;
    }
  }

  calcSMA(data, period) {
    if (data.length < period) return null;
    return data.slice(-period).reduce((a, b) => a + b, 0) / period;
  }

  calcEMA(data, period) {
    if (data.length < period) return null;
    const k = 2 / (period + 1);
    let ema = data.slice(0, period).reduce((a, b) => a + b, 0) / period;
    for (let i = period; i < data.length; i++) {
      ema = data[i] * k + ema * (1 - k);
    }
    return ema;
  }

  calcRSI(closes, period = 14) {
    if (closes.length < period + 1) return 50;
    let gains = 0, losses = 0;
    for (let i = closes.length - period; i < closes.length; i++) {
      const change = closes[i] - closes[i - 1];
      if (change > 0) gains += change;
      else losses -= change;
    }
    if (losses === 0) return 100;
    return 100 - (100 / (1 + gains / losses));
  }

  calcMACD(closes, fast = 12, slow = 26, signal = 9) {
    const emaFast = this.calcEMA(closes, fast);
    const emaSlow = this.calcEMA(closes, slow);
    if (!emaFast || !emaSlow) return { macd: 0, signal: 0, histogram: 0 };
    const macd = emaFast - emaSlow;
    const macdLine = closes.slice(-signal - 10).map((_, i, arr) => {
      const f = this.calcEMA(closes.slice(0, closes.length - signal + i), fast);
      const s = this.calcEMA(closes.slice(0, closes.length - signal + i), slow);
      return f && s ? f - s : 0;
    });
    const signalLine = this.calcEMA(macdLine.filter(v => v !== 0), signal) || 0;
    return { macd, signal: signalLine, histogram: macd - signalLine };
  }

  calcATR(klines, period = 14) {
    if (klines.length < period + 1) return 0;
    const trs = [];
    for (let i = 1; i < klines.length; i++) {
      const tr = Math.max(
        klines[i].high - klines[i].low,
        Math.abs(klines[i].high - klines[i - 1].close),
        Math.abs(klines[i].low - klines[i - 1].close)
      );
      trs.push(tr);
    }
    return trs.slice(-period).reduce((a, b) => a + b, 0) / period;
  }

  calcBollingerBands(closes, period = 20, stdDev = 2) {
    if (closes.length < period) return { upper: null, middle: null, lower: null, bandwidth: 0 };
    const slice = closes.slice(-period);
    const middle = slice.reduce((a, b) => a + b, 0) / period;
    const variance = slice.reduce((sum, p) => sum + Math.pow(p - middle, 2), 0) / period;
    const std = Math.sqrt(variance);
    return {
      upper: middle + stdDev * std,
      middle,
      lower: middle - stdDev * std,
      bandwidth: (2 * stdDev * std) / middle
    };
  }

  calcStochastic(klines, period = 14) {
    if (klines.length < period) return { k: 50, d: 50 };
    const slice = klines.slice(-period);
    const high = Math.max(...slice.map(k => k.high));
    const low = Math.min(...slice.map(k => k.low));
    const close = klines[klines.length - 1].close;
    const k = ((close - low) / (high - low)) * 100;
    const prevK = klines.length > period ? 
      ((klines[klines.length - 2].close - Math.min(...klines.slice(-period - 1, -1).map(k => k.low))) / 
       (Math.max(...klines.slice(-period - 1, -1).map(k => k.high)) - Math.min(...klines.slice(-period - 1, -1).map(k => k.low)))) * 100 : k;
    const d = (k + prevK) / 2;
    return { k, d };
  }

  calcOBV(klines) {
    let obv = 0;
    for (let i = 1; i < klines.length; i++) {
      if (klines[i].close > klines[i - 1].close) {
        obv += klines[i].volume;
      } else if (klines[i].close < klines[i - 1].close) {
        obv -= klines[i].volume;
      }
    }
    return obv;
  }

  calcVWAP(klines) {
    let sumPV = 0, sumV = 0;
    for (const k of klines.slice(-20)) {
      const typical = (k.high + k.low + k.close) / 3;
      sumPV += typical * k.volume;
      sumV += k.volume;
    }
    return sumV > 0 ? sumPV / sumV : klines[klines.length - 1].close;
  }

  calcADX(klines, period = 14) {
    if (klines.length < period * 2) return { adx: 25, plusDI: 25, minusDI: 25 };
    
    let plusDM = [], minusDM = [], tr = [];
    for (let i = 1; i < klines.length; i++) {
      const upMove = klines[i].high - klines[i - 1].high;
      const downMove = klines[i - 1].low - klines[i].low;
      plusDM.push(upMove > downMove && upMove > 0 ? upMove : 0);
      minusDM.push(downMove > upMove && downMove > 0 ? downMove : 0);
      tr.push(Math.max(
        klines[i].high - klines[i].low,
        Math.abs(klines[i].high - klines[i - 1].close),
        Math.abs(klines[i].low - klines[i - 1].close)
      ));
    }

    const smoothTR = tr.slice(-period).reduce((a, b) => a + b, 0) / period;
    const smoothPlusDM = plusDM.slice(-period).reduce((a, b) => a + b, 0) / period;
    const smoothMinusDM = minusDM.slice(-period).reduce((a, b) => a + b, 0) / period;

    const plusDI = (smoothPlusDM / smoothTR) * 100;
    const minusDI = (smoothMinusDM / smoothTR) * 100;
    const dx = Math.abs(plusDI - minusDI) / (plusDI + minusDI) * 100;
    
    return { adx: dx, plusDI, minusDI };
  }

  calcMomentum(closes, period = 10) {
    if (closes.length < period) return 0;
    return ((closes[closes.length - 1] - closes[closes.length - period - 1]) / closes[closes.length - period - 1]) * 100;
  }

  calcVolumeProfile(klines) {
    const volumes = klines.map(k => k.volume);
    const avgVolume = volumes.reduce((a, b) => a + b, 0) / volumes.length;
    const recentVolume = volumes.slice(-5).reduce((a, b) => a + b, 0) / 5;
    return {
      avgVolume,
      recentVolume,
      volumeRatio: recentVolume / avgVolume,
      volumeTrend: recentVolume > avgVolume ? 'increasing' : 'decreasing'
    };
  }

  async analyzeMarket(symbol) {
    const klines = await this.getKlines(symbol, '1h', 200);
    if (klines.length < 50) return null;

    const closes = klines.map(k => k.close);
    const currentPrice = closes[closes.length - 1];

    const sma20 = this.calcSMA(closes, 20);
    const sma50 = this.calcSMA(closes, 50);
    const ema12 = this.calcEMA(closes, 12);
    const ema26 = this.calcEMA(closes, 26);
    const rsi = this.calcRSI(closes, 14);
    const macd = this.calcMACD(closes);
    const bb = this.calcBollingerBands(closes, 20, 2);
    const stoch = this.calcStochastic(klines, 14);
    const atr = this.calcATR(klines, 14);
    const adx = this.calcADX(klines, 14);
    const obv = this.calcOBV(klines);
    const vwap = this.calcVWAP(klines);
    const momentum = this.calcMomentum(closes, 10);
    const volumeProfile = this.calcVolumeProfile(klines);

    const fundingRate = await this.getFundingRate(symbol);
    const longShortRatio = await this.getLongShortRatio(symbol);

    let bullishSignals = 0;
    let bearishSignals = 0;
    const signals = [];

    if (currentPrice > sma20) { bullishSignals += 1; signals.push('价格>SMA20'); }
    else { bearishSignals += 1; signals.push('价格<SMA20'); }

    if (sma20 > sma50) { bullishSignals += 1; signals.push('SMA20>SMA50'); }
    else { bearishSignals += 1; signals.push('SMA20<SMA50'); }

    if (macd.histogram > 0) { bullishSignals += 1.5; signals.push('MACD金叉'); }
    else { bearishSignals += 1.5; signals.push('MACD死叉'); }

    if (rsi < 30) { bullishSignals += 2; signals.push('RSI超卖'); }
    else if (rsi > 70) { bearishSignals += 2; signals.push('RSI超买'); }
    else if (rsi < 45) { bullishSignals += 0.5; }
    else if (rsi > 55) { bearishSignals += 0.5; }

    if (stoch.k < 20 && stoch.k > stoch.d) { bullishSignals += 1.5; signals.push('KDJ超卖金叉'); }
    else if (stoch.k > 80 && stoch.k < stoch.d) { bearishSignals += 1.5; signals.push('KDJ超买死叉'); }

    if (currentPrice < bb.lower) { bullishSignals += 1.5; signals.push('BB下轨支撑'); }
    else if (currentPrice > bb.upper) { bearishSignals += 1.5; signals.push('BB上轨压力'); }

    if (adx.adx > 25) {
      if (adx.plusDI > adx.minusDI) { bullishSignals += 1; signals.push('ADX趋势向上'); }
      else { bearishSignals += 1; signals.push('ADX趋势向下'); }
    }

    if (currentPrice > vwap) { bullishSignals += 0.5; signals.push('价格>VWAP'); }
    else { bearishSignals += 0.5; signals.push('价格<VWAP'); }

    if (momentum > 2) { bullishSignals += 1; signals.push('动量向上'); }
    else if (momentum < -2) { bearishSignals += 1; signals.push('动量向下'); }

    if (volumeProfile.volumeRatio > 1.5) {
      if (currentPrice > closes[closes.length - 2]) { bullishSignals += 1; signals.push('放量上涨'); }
      else { bearishSignals += 1; signals.push('放量下跌'); }
    }

    if (fundingRate < -0.0005) { bullishSignals += 0.5; signals.push('资金费率负'); }
    else if (fundingRate > 0.0005) { bearishSignals += 0.5; signals.push('资金费率正'); }

    if (longShortRatio < 0.9) { bullishSignals += 0.5; signals.push('空头过多'); }
    else if (longShortRatio > 1.1) { bearishSignals += 0.5; signals.push('多头过多'); }

    bullishSignals += this.biasFactor;
    bearishSignals -= this.biasFactor;

    const randomBias = (Math.sin(Date.now() / 10000 + this.randomSeed * 1000) * 0.5);
    bullishSignals += randomBias;
    bearishSignals -= randomBias;

    const totalSignals = bullishSignals + bearishSignals;
    const signalStrength = totalSignals > 0 ? Math.abs(bullishSignals - bearishSignals) / totalSignals : 0;
    const direction = bullishSignals > bearishSignals ? 'LONG' : (bearishSignals > bullishSignals ? 'SHORT' : 'NEUTRAL');

    return {
      symbol,
      currentPrice,
      indicators: { sma20, sma50, ema12, ema26, rsi, macd, bb, stoch, atr, adx, vwap, momentum },
      volumeProfile,
      sentiment: { fundingRate, longShortRatio },
      signals,
      bullishSignals,
      bearishSignals,
      signalStrength,
      direction,
      volatility: atr / currentPrice,
      timestamp: Date.now()
    };
  }

  calculatePositionSize(price, atr, signalStrength) {
    let maxSizePercent = this.positionSizePercent;
    if (this.preferredLeverage <= 20) {
      maxSizePercent = Math.min(0.5, this.positionSizePercent * 1.5);
    } else if (this.preferredLeverage >= 50) {
      maxSizePercent = Math.min(0.2, this.positionSizePercent * 0.8);
    }
    
    const margin = this.capital * maxSizePercent;
    const notional = margin * this.preferredLeverage;
    const size = notional / price;
    return size;
  }

  async execute() {
    const symbols = this.preferredSymbols;
    const marketAnalysis = [];
    
    for (const symbol of symbols) {
      try {
        const klines = await this.getKlines(symbol, '1h', 10);
        if (klines.length > 0) {
          const currentPrice = klines[klines.length - 1].close;
          this.marketData.set(symbol, { 
            symbol, 
            currentPrice,
            timestamp: Date.now() 
          });
        }
      } catch (e) {}
      
      const analysis = await this.analyzeMarket(symbol);
      if (analysis) {
        marketAnalysis.push(analysis);
        this.marketData.set(symbol, analysis);
      }
    }

    marketAnalysis.sort((a, b) => b.signalStrength - a.signalStrength);

    for (const analysis of marketAnalysis) {
      const { symbol, currentPrice, direction, signalStrength, indicators, volatility } = analysis;

      const existingPos = this.positions.get(symbol);

      if (direction !== 'NEUTRAL' && signalStrength >= this.minSignalStrength && !existingPos) {
        if (this.positions.size >= this.maxPositions) continue;

        const lockResult = positionLockManager.tryLock(symbol, direction, this.name);
        if (lockResult.locked) {
          continue;
        }

        const maxAllowedLeverage = this.getMaxLeverage(symbol);
        const leverage = Math.min(Math.max(this.preferredLeverage, 10), maxAllowedLeverage);
        const size = this.calculatePositionSize(currentPrice, indicators.atr, signalStrength);
        
        if (size > 0) {
          const notional = size * currentPrice;
          const openFee = notional * this.takerFee;
          const margin = notional / leverage;
          
          const maxLossPercent = leverage >= 50 ? 0.5 : 0.2;
          const stopLossPercent = Math.min(this.stopLossPercent, maxLossPercent);
          
          const stopLoss = direction === 'LONG' 
            ? currentPrice * (1 - stopLossPercent / leverage)
            : currentPrice * (1 + stopLossPercent / leverage);
          const takeProfit = direction === 'LONG'
            ? currentPrice * (1 + this.takeProfitPercent / leverage)
            : currentPrice * (1 - this.takeProfitPercent / leverage);
          
          const liquidationPrice = direction === 'LONG'
            ? currentPrice * (1 - 0.9 / leverage)
            : currentPrice * (1 + 0.9 / leverage);
          
          const position = {
            symbol,
            side: direction,
            entryPrice: currentPrice,
            markPrice: currentPrice,
            size,
            leverage,
            margin,
            stopLoss,
            takeProfit,
            liquidationPrice,
            openTime: Date.now(),
            signalStrength,
            unrealizedProfit: 0,
            openFee,
            accumulatedFundingFee: 0,
            lastFundingSettle: Date.now()
          };

          this.capital -= position.margin;
          this.capital -= openFee;
          this.totalFees += openFee;
          this.positions.set(symbol, position);
          console.log(`[${this.name}] 开仓: ${direction} ${symbol} @ ${currentPrice.toFixed(2)}, 杠杆: ${leverage}x, 保证金: ${margin.toFixed(2)}, 止损: ${stopLoss.toFixed(2)}, 强平价: ${liquidationPrice.toFixed(2)}, 信号强度: ${(signalStrength * 100).toFixed(1)}%`);
        }
      } else if (existingPos) {
        const pnl = existingPos.side === 'LONG'
          ? (currentPrice - existingPos.entryPrice) * existingPos.size
          : (existingPos.entryPrice - currentPrice) * existingPos.size;
        
        existingPos.unrealizedProfit = pnl;
        existingPos.markPrice = currentPrice;

        const now = Date.now();
        const eightHours = 8 * 60 * 60 * 1000;
        if (now - existingPos.lastFundingSettle >= eightHours) {
          const fundingRate = analysis.sentiment?.fundingRate || 0;
          const notional = existingPos.size * currentPrice;
          const fundingFee = notional * fundingRate * (existingPos.side === 'LONG' ? 1 : -1);
          
          existingPos.accumulatedFundingFee += fundingFee;
          existingPos.lastFundingSettle = now;
          this.totalFundingFees += fundingFee;
          this.capital -= fundingFee;
          
          console.log(`[${this.name}] 资金费结算: ${existingPos.side} ${symbol}, 费率: ${(fundingRate * 100).toFixed(4)}%, 费用: ${fundingFee.toFixed(4)} USDT`);
        }

        let shouldClose = false;
        let closeReason = '';

        if (existingPos.side === 'LONG') {
          if (currentPrice <= existingPos.stopLoss) {
            shouldClose = true;
            closeReason = '止损';
          } else if (currentPrice >= existingPos.takeProfit) {
            shouldClose = true;
            closeReason = '止盈';
          } else if (direction === 'SHORT' && signalStrength > existingPos.signalStrength) {
            shouldClose = true;
            closeReason = '信号反转';
          }
        } else {
          if (currentPrice >= existingPos.stopLoss) {
            shouldClose = true;
            closeReason = '止损';
          } else if (currentPrice <= existingPos.takeProfit) {
            shouldClose = true;
            closeReason = '止盈';
          } else if (direction === 'LONG' && signalStrength > existingPos.signalStrength) {
            shouldClose = true;
            closeReason = '信号反转';
          }
        }

        const holdTime = Date.now() - existingPos.openTime;
        if (holdTime > 48 * 60 * 60 * 1000 && pnl < 0) {
          shouldClose = true;
          closeReason = '持仓超时止损';
        }

        if (shouldClose) {
          this.closePosition(symbol, currentPrice, closeReason);
        }
      }
    }

    return this.getStats();
  }

  closePosition(symbol, exitPrice, reason = 'signal') {
    const pos = this.positions.get(symbol);
    if (!pos) return null;

    const pnl = pos.side === 'LONG'
      ? (exitPrice - pos.entryPrice) * pos.size
      : (pos.entryPrice - exitPrice) * pos.size;

    const closeNotional = pos.size * exitPrice;
    const closeFee = closeNotional * this.takerFee;
    const totalFees = pos.openFee + closeFee + pos.accumulatedFundingFee;
    const netPnl = pnl - closeFee - pos.accumulatedFundingFee;

    this.capital += pos.margin + netPnl;
    this.totalFees += closeFee;

    const trade = {
      ...pos,
      exitPrice,
      pnl: netPnl,
      grossPnl: pnl,
      openFee: pos.openFee,
      closeFee,
      fundingFee: pos.accumulatedFundingFee,
      totalFees,
      pnlPercent: (netPnl / pos.margin) * 100,
      closeTime: Date.now(),
      reason
    };

    this.tradeHistory.push(trade);
    this.positions.delete(symbol);
    positionLockManager.release(symbol, pos.side);

    if (this.capital > this.peakCapital) {
      this.peakCapital = this.capital;
    }
    const drawdown = (this.peakCapital - this.capital) / this.peakCapital;
    this.maxDrawdown = Math.max(this.maxDrawdown, drawdown);

    console.log(`[${this.name}] 平仓: ${pos.side} ${symbol} @ ${exitPrice.toFixed(2)}, 毛盈亏: ${pnl.toFixed(2)}, 净盈亏: ${netPnl.toFixed(2)} USDT (${trade.pnlPercent.toFixed(2)}%), 手续费: ${totalFees.toFixed(4)}, 原因: ${reason}`);
    return trade;
  }

  getStats() {
    const currentPrices = {};
    for (const [symbol, analysis] of this.marketData) {
      currentPrices[symbol] = analysis.currentPrice;
    }

    let totalAssets = this.capital;
    const holdings = [];

    for (const [symbol, pos] of this.positions) {
      const price = currentPrices[symbol] || pos.markPrice || pos.entryPrice;
      const pnl = pos.side === 'LONG'
        ? (price - pos.entryPrice) * pos.size
        : (pos.entryPrice - price) * pos.size;
      
      totalAssets += pos.margin + pnl;

      holdings.push({
        symbol: symbol.replace('USDT', ''),
        exchange: 'binance',
        account: 'futures',
        side: pos.side,
        amount: pos.size,
        entryPrice: pos.entryPrice,
        markPrice: price,
        price: price,
        leverage: pos.leverage.toString(),
        margin: pos.margin,
        unrealizedProfit: pnl,
        roe: (pnl / pos.margin) * 100,
        notional: pos.size * price,
        valueUSDT: pos.margin + pnl,
        liquidationPrice: pos.stopLoss
      });
    }

    const totalPnL = totalAssets - this.initialCapital;
    const totalReturn = (totalPnL / this.initialCapital) * 100;
    const winningTrades = this.tradeHistory.filter(t => t.pnl > 0);

    return {
      totalAssets,
      capital: this.capital,
      totalPnL,
      totalReturn,
      maxDrawdown: this.maxDrawdown * 100,
      winRate: this.tradeHistory.length > 0 
        ? (winningTrades.length / this.tradeHistory.length) * 100 
        : 0,
      totalTrades: this.tradeHistory.length,
      winningTrades: winningTrades.length,
      totalFees: this.totalFees,
      totalFundingFees: this.totalFundingFees,
      positions: holdings,
      positionCount: this.positions.size
    };
  }
}

class TrendFollowingBot extends AdvancedStrategy {
  constructor(name, initialCapital = 10000) {
    super(name, initialCapital, {
      stopLossPercent: 0.04,
      takeProfitPercent: 0.12,
      maxPositions: 3,
      positionSizePercent: 0.45,
      minSignalStrength: 0.5,
      riskPerTrade: 0.03,
      preferredSymbols: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'DOGEUSDT', 'XRPUSDT'],
      biasFactor: 0.3,
      randomSeed: 1,
      preferredLeverage: 20,
      coinPreference: 'mainstream',
      exchange: 'binance'
    });
  }
}

class MeanReversionBot extends AdvancedStrategy {
  constructor(name, initialCapital = 10000) {
    super(name, initialCapital, {
      stopLossPercent: 0.5,
      takeProfitPercent: 1.0,
      maxPositions: 2,
      positionSizePercent: 0.2,
      minSignalStrength: 0.65,
      riskPerTrade: 0.02,
      preferredSymbols: ['BTCUSDT', 'ETHUSDT', 'DOGEUSDT', 'SOLUSDT'],
      biasFactor: -0.3,
      randomSeed: 2,
      preferredLeverage: 50,
      coinPreference: 'mainstream',
      exchange: 'okx'
    });
  }

  async analyzeMarket(symbol) {
    const base = await super.analyzeMarket(symbol);
    if (!base) return null;

    const { rsi, stoch, bb, adx } = base.indicators;
    
    if (adx && adx.adx > 40) {
      base.signalStrength *= 0.3;
      base.signals.push('趋势过强，跳过');
    }

    if (rsi > 35 && rsi < 65) {
      base.signalStrength *= 0.4;
    }

    if (stoch.k > 25 && stoch.k < 75) {
      base.signalStrength *= 0.6;
    }

    if (base.signalStrength < 0.65) {
      return null;
    }

    return base;
  }
}

class MomentumBot extends AdvancedStrategy {
  constructor(name, initialCapital = 10000) {
    super(name, initialCapital, {
      stopLossPercent: 0.05,
      takeProfitPercent: 0.15,
      maxPositions: 2,
      positionSizePercent: 0.5,
      minSignalStrength: 0.65,
      riskPerTrade: 0.04,
      preferredSymbols: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'DOGEUSDT', 'XRPUSDT'],
      biasFactor: 0.15,
      randomSeed: 3,
      preferredLeverage: 20,
      coinPreference: 'mainstream',
      exchange: 'binance'
    });
  }

  async analyzeMarket(symbol) {
    const base = await super.analyzeMarket(symbol);
    if (!base) return null;

    const { momentum, volumeProfile } = base.indicators || {};
    
    if (momentum !== undefined && volumeProfile && Math.abs(momentum) > 3 && volumeProfile.volumeRatio > 1.3) {
      base.signalStrength *= 1.3;
    }

    return base;
  }
}

class BreakoutBot extends AdvancedStrategy {
  constructor(name, initialCapital = 10000) {
    super(name, initialCapital, {
      stopLossPercent: 0.5,
      takeProfitPercent: 1.0,
      maxPositions: 2,
      positionSizePercent: 0.25,
      minSignalStrength: 0.7,
      riskPerTrade: 0.025,
      preferredSymbols: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'DOGEUSDT'],
      biasFactor: 0.05,
      randomSeed: 4,
      preferredLeverage: 50,
      coinPreference: 'mainstream',
      exchange: 'okx'
    });
  }

  async analyzeMarket(symbol) {
    const base = await super.analyzeMarket(symbol);
    if (!base) return null;

    const klines = await this.getKlines(symbol, '4h', 50);
    if (klines.length < 40) return base;

    const lookback = 20;
    const recentHigh = Math.max(...klines.slice(-lookback - 1, -1).map(k => k.high));
    const recentLow = Math.min(...klines.slice(-lookback - 1, -1).map(k => k.low));
    const currentPrice = base.currentPrice;
    const range = recentHigh - recentLow;
    const breakoutThreshold = range * 0.02;

    const { volumeProfile, adx } = base.indicators || {};
    
    if (adx && adx.adx < 20) {
      base.signalStrength *= 0.5;
      base.signals.push('ADX过低，趋势不明确');
    }

    if (currentPrice > recentHigh + breakoutThreshold && volumeProfile && volumeProfile.volumeRatio > 1.2) {
      base.direction = 'LONG';
      base.signalStrength = Math.max(base.signalStrength, 0.75);
      base.signals.push('放量突破前高');
    } else if (currentPrice < recentLow - breakoutThreshold && volumeProfile && volumeProfile.volumeRatio > 1.2) {
      base.direction = 'SHORT';
      base.signalStrength = Math.max(base.signalStrength, 0.75);
      base.signals.push('放量突破前低');
    } else {
      base.signalStrength *= 0.3;
    }

    if (base.signalStrength < 0.7) {
      return null;
    }

    return base;
  }
}

class ScalpingBot extends AdvancedStrategy {
  constructor(name, initialCapital = 10000) {
    super(name, initialCapital, {
      stopLossPercent: 0.5,
      takeProfitPercent: 1.0,
      maxPositions: 2,
      positionSizePercent: 0.3,
      minSignalStrength: 0.65,
      riskPerTrade: 0.015,
      preferredSymbols: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'DOGEUSDT'],
      biasFactor: 0.1,
      randomSeed: 5,
      preferredLeverage: 50,
      coinPreference: 'mainstream',
      exchange: 'huobi'
    });
  }

  async analyzeMarket(symbol) {
    const klines = await this.getKlines(symbol, '15m', 100);
    if (klines.length < 50) return null;

    const closes = klines.map(k => k.close);
    const currentPrice = closes[closes.length - 1];

    const ema9 = this.calcEMA(closes, 9);
    const ema21 = this.calcEMA(closes, 21);
    const rsi = this.calcRSI(closes, 14);
    const stoch = this.calcStochastic(klines, 14);
    const bb = this.calcBollingerBands(closes, 20, 2);

    let bullishSignals = 0;
    let bearishSignals = 0;
    const signals = [];

    if (ema9 > ema21) { 
      bullishSignals += 2; 
      signals.push('EMA9>EMA21'); 
    } else { 
      bearishSignals += 2; 
      signals.push('EMA9<EMA21'); 
    }

    if (rsi < 35 && stoch.k < 30) { 
      bullishSignals += 2.5; 
      signals.push('RSI+KDJ超卖'); 
    } else if (rsi > 65 && stoch.k > 70) { 
      bearishSignals += 2.5; 
      signals.push('RSI+KDJ超买'); 
    } else if (rsi > 45 && rsi < 55) {
      bullishSignals *= 0.5;
      bearishSignals *= 0.5;
    }

    if (currentPrice < bb.lower && stoch.k > stoch.d) {
      bullishSignals += 1.5;
      signals.push('BB下轨反弹');
    } else if (currentPrice > bb.upper && stoch.k < stoch.d) {
      bearishSignals += 1.5;
      signals.push('BB上轨回落');
    }

    bullishSignals += this.biasFactor;
    bearishSignals -= this.biasFactor;
    const randomBias = (Math.sin(Date.now() / 10000 + this.randomSeed * 1000) * 0.3);
    bullishSignals += randomBias;
    bearishSignals -= randomBias;

    const totalSignals = bullishSignals + bearishSignals;
    const signalStrength = totalSignals > 0 ? Math.abs(bullishSignals - bearishSignals) / totalSignals : 0;
    const direction = bullishSignals > bearishSignals ? 'LONG' : (bearishSignals > bullishSignals ? 'SHORT' : 'NEUTRAL');

    if (signalStrength < 0.65) {
      return null;
    }

    return {
      symbol,
      currentPrice,
      indicators: { ema9, ema21, rsi, stoch, bb },
      signalStrength,
      direction,
      volatility: 0.02,
      signals,
      bullishSignals,
      bearishSignals,
      timestamp: Date.now()
    };
  }
}

class SwingTradingBot extends AdvancedStrategy {
  constructor(name, initialCapital = 10000) {
    super(name, initialCapital, {
      stopLossPercent: 0.06,
      takeProfitPercent: 0.18,
      maxPositions: 2,
      positionSizePercent: 0.5,
      minSignalStrength: 0.55,
      riskPerTrade: 0.04,
      preferredSymbols: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'DOGEUSDT', 'XRPUSDT'],
      biasFactor: -0.1,
      randomSeed: 6,
      preferredLeverage: 10,
      coinPreference: 'mainstream',
      exchange: 'gate'
    });
  }
}

module.exports = {
  AdvancedStrategy,
  TrendFollowingBot,
  MeanReversionBot,
  MomentumBot,
  BreakoutBot,
  ScalpingBot,
  SwingTradingBot
};
