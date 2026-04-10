const axios = require('axios');
const https = require('https');
const { HttpsProxyAgent } = require('https-proxy-agent');
const dayjs = require('dayjs');

const getProxyUrl = () => process.env.HTTPS_PROXY || process.env.HTTP_PROXY || '';

const createAxios = () => {
  const proxyUrl = getProxyUrl();
  const proxyAgent = proxyUrl ? new HttpsProxyAgent(proxyUrl, { timeout: 60000, keepAlive: true }) : null;
  return axios.create({
    timeout: 30000,
    httpsAgent: proxyAgent || new https.Agent({ rejectUnauthorized: false, keepAlive: true }),
    proxy: false
  });
};

class BaseStrategy {
  constructor(name, initialCapital = 10000) {
    this.name = name;
    this.initialCapital = initialCapital;
    this.capital = initialCapital;
    this.positions = [];
    this.tradeHistory = [];
    this.maxDrawdown = 0;
    this.stopLossPercent = 0.05;
  }

  async getKlines(symbol, interval = '1h', limit = 100) {
    const client = createAxios();
    try {
      const res = await client.get('https://fapi.binance.com/fapi/v1/klines', {
        params: { symbol, interval, limit }
      });
      return res.data.map(k => ({
        time: k[0],
        open: parseFloat(k[1]),
        high: parseFloat(k[2]),
        low: parseFloat(k[3]),
        close: parseFloat(k[4]),
        volume: parseFloat(k[5])
      }));
    } catch (e) {
      console.error(`[${this.name}] 获取K线失败:`, e.message);
      return [];
    }
  }

  async getCurrentPrice(symbol) {
    const client = createAxios();
    try {
      const res = await client.get('https://fapi.binance.com/fapi/v1/ticker/price', {
        params: { symbol }
      });
      return parseFloat(res.data.price);
    } catch (e) {
      console.error(`[${this.name}] 获取价格失败:`, e.message);
      return null;
    }
  }

  calculateMA(prices, period) {
    if (prices.length < period) return null;
    const slice = prices.slice(-period);
    return slice.reduce((a, b) => a + b, 0) / period;
  }

  calculateRSI(prices, period = 14) {
    if (prices.length < period + 1) return 50;
    let gains = 0, losses = 0;
    for (let i = prices.length - period; i < prices.length; i++) {
      const change = prices[i] - prices[i - 1];
      if (change > 0) gains += change;
      else losses -= change;
    }
    const avgGain = gains / period;
    const avgLoss = losses / period;
    if (avgLoss === 0) return 100;
    const rs = avgGain / avgLoss;
    return 100 - (100 / (1 + rs));
  }

  calculateATR(klines, period = 14) {
    if (klines.length < period + 1) return 0;
    const trs = [];
    for (let i = 1; i < klines.length; i++) {
      const high = klines[i].high;
      const low = klines[i].low;
      const prevClose = klines[i - 1].close;
      const tr = Math.max(high - low, Math.abs(high - prevClose), Math.abs(low - prevClose));
      trs.push(tr);
    }
    return trs.slice(-period).reduce((a, b) => a + b, 0) / period;
  }

  calculateBollingerBands(prices, period = 20, stdDev = 2) {
    if (prices.length < period) return { upper: null, middle: null, lower: null };
    const slice = prices.slice(-period);
    const middle = slice.reduce((a, b) => a + b, 0) / period;
    const variance = slice.reduce((sum, p) => sum + Math.pow(p - middle, 2), 0) / period;
    const std = Math.sqrt(variance);
    return {
      upper: middle + stdDev * std,
      middle,
      lower: middle - stdDev * std
    };
  }

  openPosition(symbol, side, entryPrice, size, leverage = 1) {
    const notional = size * entryPrice;
    const margin = notional / leverage;
    
    if (margin > this.capital * 0.3) {
      console.log(`[${this.name}] 保证金不足，跳过开仓`);
      return null;
    }

    const stopLoss = side === 'LONG' 
      ? entryPrice * (1 - this.stopLossPercent / leverage)
      : entryPrice * (1 + this.stopLossPercent / leverage);

    const position = {
      symbol,
      side,
      entryPrice,
      size,
      leverage,
      margin,
      notional,
      stopLoss,
      openTime: Date.now(),
      unrealizedProfit: 0
    };

    this.positions.push(position);
    this.capital -= margin;
    
    console.log(`[${this.name}] 开仓: ${side} ${symbol} @ ${entryPrice}, 大小: ${size}, 杠杆: ${leverage}x, 止损: ${stopLoss.toFixed(2)}`);
    return position;
  }

  closePosition(index, exitPrice, reason = 'signal') {
    const pos = this.positions[index];
    if (!pos) return null;

    const pnl = pos.side === 'LONG'
      ? (exitPrice - pos.entryPrice) * pos.size
      : (pos.entryPrice - exitPrice) * pos.size;

    this.capital += pos.margin + pnl;
    
    const trade = {
      ...pos,
      exitPrice,
      pnl,
      pnlPercent: (pnl / pos.margin) * 100,
      closeTime: Date.now(),
      reason
    };
    
    this.tradeHistory.push(trade);
    this.positions.splice(index, 1);

    const totalPnl = this.capital - this.initialCapital;
    const drawdown = Math.max(0, (this.initialCapital - this.capital) / this.initialCapital);
    this.maxDrawdown = Math.max(this.maxDrawdown, drawdown);

    console.log(`[${this.name}] 平仓: ${pos.side} ${pos.symbol} @ ${exitPrice}, 盈亏: ${pnl.toFixed(2)} USDT (${trade.pnlPercent.toFixed(2)}%), 原因: ${reason}`);
    return trade;
  }

  updatePositions(currentPrices) {
    for (let i = this.positions.length - 1; i >= 0; i--) {
      const pos = this.positions[i];
      const price = currentPrices[pos.symbol];
      if (!price) continue;

      pos.unrealizedProfit = pos.side === 'LONG'
        ? (price - pos.entryPrice) * pos.size
        : (pos.entryPrice - price) * pos.size;

      if (pos.side === 'LONG' && price <= pos.stopLoss) {
        this.closePosition(i, price, 'stop_loss');
      } else if (pos.side === 'SHORT' && price >= pos.stopLoss) {
        this.closePosition(i, price, 'stop_loss');
      }
    }
  }

  getTotalAssets(currentPrices) {
    let total = this.capital;
    for (const pos of this.positions) {
      const price = currentPrices[pos.symbol] || pos.entryPrice;
      const pnl = pos.side === 'LONG'
        ? (price - pos.entryPrice) * pos.size
        : (pos.entryPrice - price) * pos.size;
      total += pos.margin + pnl;
    }
    return total;
  }

  getHoldings(currentPrices) {
    return this.positions.map(pos => {
      const price = currentPrices[pos.symbol] || pos.entryPrice;
      const pnl = pos.side === 'LONG'
        ? (price - pos.entryPrice) * pos.size
        : (pos.entryPrice - price) * pos.size;
      const roe = (pnl / pos.margin) * 100;
      
      return {
        symbol: pos.symbol.replace('USDT', ''),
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
        roe: roe,
        notional: pos.size * price,
        valueUSDT: pos.margin + pnl,
        liquidationPrice: pos.stopLoss
      };
    });
  }

  getStats(currentPrices) {
    const totalAssets = this.getTotalAssets(currentPrices);
    const totalPnL = totalAssets - this.initialCapital;
    const totalReturn = (totalPnL / this.initialCapital) * 100;
    
    return {
      totalAssets,
      totalPnL,
      totalReturn,
      maxDrawdown: this.maxDrawdown * 100,
      winRate: this.tradeHistory.length > 0 
        ? (this.tradeHistory.filter(t => t.pnl > 0).length / this.tradeHistory.length) * 100 
        : 0,
      totalTrades: this.tradeHistory.length
    };
  }

  async analyze() {
    throw new Error('子类必须实现 analyze 方法');
  }
}

class TrendFollowingStrategy extends BaseStrategy {
  constructor(name, initialCapital = 10000) {
    super(name, initialCapital);
    this.fastPeriod = 10;
    this.slowPeriod = 30;
    this.rsiPeriod = 14;
    this.symbols = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'];
  }

  async analyze() {
    const signals = [];
    
    for (const symbol of this.symbols) {
      const klines = await this.getKlines(symbol, '1h', 100);
      if (klines.length < 50) continue;

      const closes = klines.map(k => k.close);
      const fastMA = this.calculateMA(closes, this.fastPeriod);
      const slowMA = this.calculateMA(closes, this.slowPeriod);
      const rsi = this.calculateRSI(closes, this.rsiPeriod);
      const currentPrice = closes[closes.length - 1];
      const prevFastMA = this.calculateMA(closes.slice(0, -1), this.fastPeriod);
      const prevSlowMA = this.calculateMA(closes.slice(0, -1), this.slowPeriod);

      const crossUp = prevFastMA <= prevSlowMA && fastMA > slowMA;
      const crossDown = prevFastMA >= prevSlowMA && fastMA < slowMA;

      signals.push({
        symbol,
        currentPrice,
        fastMA,
        slowMA,
        rsi,
        crossUp,
        crossDown,
        trend: fastMA > slowMA ? 'UP' : 'DOWN'
      });
    }

    return signals;
  }

  async execute() {
    const signals = await this.analyze();
    const currentPrices = {};
    
    for (const signal of signals) {
      currentPrices[signal.symbol] = signal.currentPrice;

      const existingPos = this.positions.find(p => p.symbol === signal.symbol);
      
      if (signal.crossUp && signal.rsi < 70 && !existingPos) {
        const leverage = 3;
        const size = (this.capital * 0.2 * leverage) / signal.currentPrice;
        this.openPosition(signal.symbol, 'LONG', signal.currentPrice, size, leverage);
      } else if (signal.crossDown && signal.rsi > 30 && !existingPos) {
        const leverage = 3;
        const size = (this.capital * 0.2 * leverage) / signal.currentPrice;
        this.openPosition(signal.symbol, 'SHORT', signal.currentPrice, size, leverage);
      } else if (existingPos) {
        if (existingPos.side === 'LONG' && signal.crossDown) {
          const idx = this.positions.indexOf(existingPos);
          this.closePosition(idx, signal.currentPrice, 'signal');
        } else if (existingPos.side === 'SHORT' && signal.crossUp) {
          const idx = this.positions.indexOf(existingPos);
          this.closePosition(idx, signal.currentPrice, 'signal');
        }
      }
    }

    this.updatePositions(currentPrices);
    return this.getStats(currentPrices);
  }
}

class GridTradingStrategy extends BaseStrategy {
  constructor(name, initialCapital = 10000) {
    super(name, initialCapital);
    this.symbol = 'BTCUSDT';
    this.gridCount = 10;
    this.gridSpacing = 0.01;
    this.basePrice = null;
    this.gridOrders = [];
  }

  async analyze() {
    const klines = await this.getKlines(this.symbol, '1h', 50);
    if (klines.length < 20) return null;

    const closes = klines.map(k => k.close);
    const currentPrice = closes[closes.length - 1];
    const atr = this.calculateATR(klines, 14);
    
    if (!this.basePrice) {
      this.basePrice = currentPrice;
      this.gridSpacing = atr / currentPrice;
      this._initGridOrders(currentPrice);
    }

    return { currentPrice, atr, basePrice: this.basePrice };
  }

  _initGridOrders(currentPrice) {
    this.gridOrders = [];
    const halfGrids = Math.floor(this.gridCount / 2);
    
    for (let i = -halfGrids; i <= halfGrids; i++) {
      const price = currentPrice * (1 + i * this.gridSpacing);
      this.gridOrders.push({
        price,
        side: i < 0 ? 'LONG' : 'SHORT',
        filled: false
      });
    }
    
    console.log(`[${this.name}] 初始化网格: ${this.gridOrders.length} 个订单, 间距: ${(this.gridSpacing * 100).toFixed(2)}%`);
  }

  async execute() {
    const analysis = await this.analyze();
    if (!analysis) return this.getStats({ [this.symbol]: this.basePrice });

    const { currentPrice } = analysis;
    const currentPrices = { [this.symbol]: currentPrice };

    for (const order of this.gridOrders) {
      if (order.filled) continue;

      const existingPos = this.positions.find(p => p.symbol === this.symbol && p.side === order.side);
      
      if (order.side === 'LONG' && currentPrice <= order.price && !existingPos) {
        const size = (this.capital * 0.1) / currentPrice;
        this.openPosition(this.symbol, 'LONG', currentPrice, size, 2);
        order.filled = true;
      } else if (order.side === 'SHORT' && currentPrice >= order.price && !existingPos) {
        const size = (this.capital * 0.1) / currentPrice;
        this.openPosition(this.symbol, 'SHORT', currentPrice, size, 2);
        order.filled = true;
      }
    }

    for (let i = this.positions.length - 1; i >= 0; i--) {
      const pos = this.positions[i];
      const targetPrice = pos.side === 'LONG'
        ? pos.entryPrice * (1 + this.gridSpacing)
        : pos.entryPrice * (1 - this.gridSpacing);
      
      if ((pos.side === 'LONG' && currentPrice >= targetPrice) ||
          (pos.side === 'SHORT' && currentPrice <= targetPrice)) {
        this.closePosition(i, currentPrice, 'grid_profit');
        
        const gridOrder = this.gridOrders.find(o => 
          (o.side === 'LONG' && o.price <= pos.entryPrice) ||
          (o.side === 'SHORT' && o.price >= pos.entryPrice)
        );
        if (gridOrder) gridOrder.filled = false;
      }
    }

    this.updatePositions(currentPrices);
    return this.getStats(currentPrices);
  }
}

class BreakoutStrategy extends BaseStrategy {
  constructor(name, initialCapital = 10000) {
    super(name, initialCapital);
    this.lookbackPeriod = 20;
    this.symbols = ['BTCUSDT', 'ETHUSDT', 'BNBUSDT'];
  }

  async analyze() {
    const signals = [];

    for (const symbol of this.symbols) {
      const klines = await this.getKlines(symbol, '4h', this.lookbackPeriod + 10);
      if (klines.length < this.lookbackPeriod) continue;

      const lookbackKlines = klines.slice(-this.lookbackPeriod - 1, -1);
      const high = Math.max(...lookbackKlines.map(k => k.high));
      const low = Math.min(...lookbackKlines.map(k => k.low));
      const currentPrice = klines[klines.length - 1].close;
      const currentHigh = klines[klines.length - 1].high;
      const currentLow = klines[klines.length - 1].low;

      const breakoutUp = currentHigh > high;
      const breakoutDown = currentLow < low;

      signals.push({
        symbol,
        currentPrice,
        high,
        low,
        breakoutUp,
        breakoutDown,
        range: high - low
      });
    }

    return signals;
  }

  async execute() {
    const signals = await this.analyze();
    const currentPrices = {};

    for (const signal of signals) {
      currentPrices[signal.symbol] = signal.currentPrice;

      const existingPos = this.positions.find(p => p.symbol === signal.symbol);

      if (signal.breakoutUp && !existingPos) {
        const leverage = 5;
        const size = (this.capital * 0.15 * leverage) / signal.currentPrice;
        this.openPosition(signal.symbol, 'LONG', signal.currentPrice, size, leverage);
      } else if (signal.breakoutDown && !existingPos) {
        const leverage = 5;
        const size = (this.capital * 0.15 * leverage) / signal.currentPrice;
        this.openPosition(signal.symbol, 'SHORT', signal.currentPrice, size, leverage);
      } else if (existingPos) {
        const holdTime = Date.now() - existingPos.openTime;
        if (holdTime > 24 * 60 * 60 * 1000) {
          const idx = this.positions.indexOf(existingPos);
          this.closePosition(idx, signal.currentPrice, 'time_exit');
        }
      }
    }

    this.updatePositions(currentPrices);
    return this.getStats(currentPrices);
  }
}

class MeanReversionStrategy extends BaseStrategy {
  constructor(name, initialCapital = 10000) {
    super(name, initialCapital);
    this.period = 20;
    this.symbols = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'];
  }

  async analyze() {
    const signals = [];

    for (const symbol of this.symbols) {
      const klines = await this.getKlines(symbol, '1h', this.period + 10);
      if (klines.length < this.period) continue;

      const closes = klines.map(k => k.close);
      const currentPrice = closes[closes.length - 1];
      const bb = this.calculateBollingerBands(closes, this.period);
      const rsi = this.calculateRSI(closes, 14);

      signals.push({
        symbol,
        currentPrice,
        upperBB: bb.upper,
        middleBB: bb.middle,
        lowerBB: bb.lower,
        rsi,
        oversold: currentPrice < bb.lower && rsi < 30,
        overbought: currentPrice > bb.upper && rsi > 70
      });
    }

    return signals;
  }

  async execute() {
    const signals = await this.analyze();
    const currentPrices = {};

    for (const signal of signals) {
      currentPrices[signal.symbol] = signal.currentPrice;

      const existingPos = this.positions.find(p => p.symbol === signal.symbol);

      if (signal.oversold && !existingPos) {
        const leverage = 2;
        const size = (this.capital * 0.25 * leverage) / signal.currentPrice;
        this.openPosition(signal.symbol, 'LONG', signal.currentPrice, size, leverage);
      } else if (signal.overbought && !existingPos) {
        const leverage = 2;
        const size = (this.capital * 0.25 * leverage) / signal.currentPrice;
        this.openPosition(signal.symbol, 'SHORT', signal.currentPrice, size, leverage);
      } else if (existingPos) {
        if (existingPos.side === 'LONG' && signal.currentPrice >= signal.middleBB) {
          const idx = this.positions.indexOf(existingPos);
          this.closePosition(idx, signal.currentPrice, 'mean_reversion');
        } else if (existingPos.side === 'SHORT' && signal.currentPrice <= signal.middleBB) {
          const idx = this.positions.indexOf(existingPos);
          this.closePosition(idx, signal.currentPrice, 'mean_reversion');
        }
      }
    }

    this.updatePositions(currentPrices);
    return this.getStats(currentPrices);
  }
}

class MomentumStrategy extends BaseStrategy {
  constructor(name, initialCapital = 10000) {
    super(name, initialCapital);
    this.lookbackPeriod = 14;
    this.symbols = ['BTCUSDT', 'ETHUSDT', 'DOGEUSDT', 'PEPEUSDT'];
  }

  async analyze() {
    const signals = [];

    for (const symbol of this.symbols) {
      const klines = await this.getKlines(symbol, '1h', this.lookbackPeriod + 5);
      if (klines.length < this.lookbackPeriod) continue;

      const closes = klines.map(k => k.close);
      const volumes = klines.map(k => k.volume);
      const currentPrice = closes[closes.length - 1];
      const prevPrice = closes[closes.length - this.lookbackPeriod - 1];
      
      const priceChange = (currentPrice - prevPrice) / prevPrice;
      const avgVolume = volumes.slice(-this.lookbackPeriod).reduce((a, b) => a + b, 0) / this.lookbackPeriod;
      const currentVolume = volumes[volumes.length - 1];
      const volumeRatio = currentVolume / avgVolume;

      const momentum = priceChange * volumeRatio;

      signals.push({
        symbol,
        currentPrice,
        priceChange,
        volumeRatio,
        momentum,
        strongUp: momentum > 0.05,
        strongDown: momentum < -0.05
      });
    }

    return signals;
  }

  async execute() {
    const signals = await this.analyze();
    const currentPrices = {};

    for (const signal of signals) {
      currentPrices[signal.symbol] = signal.currentPrice;

      const existingPos = this.positions.find(p => p.symbol === signal.symbol);

      if (signal.strongUp && !existingPos) {
        const leverage = 4;
        const size = (this.capital * 0.2 * leverage) / signal.currentPrice;
        this.openPosition(signal.symbol, 'LONG', signal.currentPrice, size, leverage);
      } else if (signal.strongDown && !existingPos) {
        const leverage = 4;
        const size = (this.capital * 0.2 * leverage) / signal.currentPrice;
        this.openPosition(signal.symbol, 'SHORT', signal.currentPrice, size, leverage);
      } else if (existingPos) {
        const holdTime = Date.now() - existingPos.openTime;
        if (holdTime > 12 * 60 * 60 * 1000) {
          const idx = this.positions.indexOf(existingPos);
          this.closePosition(idx, signal.currentPrice, 'momentum_fade');
        }
      }
    }

    this.updatePositions(currentPrices);
    return this.getStats(currentPrices);
  }
}

class VolatilityStrategy extends BaseStrategy {
  constructor(name, initialCapital = 10000) {
    super(name, initialCapital);
    this.atrMultiplier = 2;
    this.symbols = ['BTCUSDT', 'ETHUSDT'];
  }

  async analyze() {
    const signals = [];

    for (const symbol of this.symbols) {
      const klines = await this.getKlines(symbol, '1h', 50);
      if (klines.length < 30) continue;

      const closes = klines.map(k => k.close);
      const currentPrice = closes[closes.length - 1];
      const atr = this.calculateATR(klines, 14);
      const atrPercent = atr / currentPrice;
      const rsi = this.calculateRSI(closes, 14);

      const bb = this.calculateBollingerBands(closes, 20, this.atrMultiplier);
      const bandwidth = (bb.upper - bb.lower) / bb.middle;

      signals.push({
        symbol,
        currentPrice,
        atr,
        atrPercent,
        bandwidth,
        rsi,
        highVolatility: bandwidth > 0.06,
        lowVolatility: bandwidth < 0.02
      });
    }

    return signals;
  }

  async execute() {
    const signals = await this.analyze();
    const currentPrices = {};

    for (const signal of signals) {
      currentPrices[signal.symbol] = signal.currentPrice;

      const existingPos = this.positions.find(p => p.symbol === signal.symbol);

      if (signal.highVolatility && signal.rsi < 40 && !existingPos) {
        const leverage = 3;
        const size = (this.capital * 0.2 * leverage) / signal.currentPrice;
        this.openPosition(signal.symbol, 'LONG', signal.currentPrice, size, leverage);
      } else if (signal.highVolatility && signal.rsi > 60 && !existingPos) {
        const leverage = 3;
        const size = (this.capital * 0.2 * leverage) / signal.currentPrice;
        this.openPosition(signal.symbol, 'SHORT', signal.currentPrice, size, leverage);
      } else if (existingPos && signal.lowVolatility) {
        const idx = this.positions.indexOf(existingPos);
        this.closePosition(idx, signal.currentPrice, 'volatility_compression');
      }
    }

    this.updatePositions(currentPrices);
    return this.getStats(currentPrices);
  }
}

module.exports = {
  BaseStrategy,
  TrendFollowingStrategy,
  GridTradingStrategy,
  BreakoutStrategy,
  MeanReversionStrategy,
  MomentumStrategy,
  VolatilityStrategy
};
