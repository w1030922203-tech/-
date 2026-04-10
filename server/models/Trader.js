const mongoose = require('mongoose');

const traderSchema = new mongoose.Schema({
  traderId: { type: String, required: true, unique: true },
  nickname: { type: String, required: true },
  avatar: { type: String, default: '' },
  exchange: { type: String, required: true, enum: ['binance', 'okx'] },
  
  sourceType: { type: String, default: 'manual', enum: ['manual', 'api', 'crawler', 'github', 'copytrade_api', 'copytrade_daily'] },
  sourceUrl: { type: String, default: '' },
  
  leadPortfolioId: { type: String, default: '' },
  aum: { type: Number, default: 0 },
  marginBalance: { type: Number, default: 0 },
  mdd: { type: Number, default: 0 },
  sharpRatio: { type: Number, default: 0 },
  apiKeyTag: { type: String, default: null },
  chartItems: [{ value: Number, dataType: String, dateTime: Number }],
  
  roi: { type: Number, default: 0 },
  historyRoi: { type: Number, default: 0 },
  winRate: { type: Number, default: 0 },
  totalTrades: { type: Number, default: 0 },
  totalFollowers: { type: Number, default: 0 },
  pnl: { type: Number, default: 0 },
  
  pnlRatios: [{
    beginTs: Number,
    pnlRatio: Number
  }],
  
  positions: [{
    symbol: String,
    side: { type: String, enum: ['LONG', 'SHORT'] },
    entryPrice: Number,
    markPrice: Number,
    amount: Number,
    leverage: Number,
    unrealizedProfit: Number,
    roe: Number,
    openTime: Date,
    updatedAt: Date
  }],
  
  totalAssets: { type: Number, default: 0 },
  initialAssets: { type: Number, default: 0 },
  
  virtualUserId: { type: String, default: null },
  syncEnabled: { type: Boolean, default: true },
  lastSyncAt: { type: Date, default: null },
  syncError: { type: String, default: '' },
  
  status: { type: String, default: 'active', enum: ['active', 'inactive', 'error'] },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now }
}, { versionKey: false });

traderSchema.index({ exchange: 1, status: 1 });
traderSchema.index({ virtualUserId: 1 });

module.exports = mongoose.model('Trader', traderSchema);
