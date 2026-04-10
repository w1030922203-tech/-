const mongoose = require('mongoose');

const snapshotSchema = new mongoose.Schema({
  userId:      { type: String, required: true },
  date:        { type: String, required: true },
  totalAssets: { type: Number, required: true },
  totalCost:   { type: Number, default: 0 },
  shares:      { type: Number, default: 0 },
  nav:         { type: Number, default: 1 },
  netDeposit:  { type: Number, default: 0 },
  unrealizedProfit: { type: Number, default: 0 },
  realizedPnl: { type: Number, default: 0 },
  holdings: [{
    symbol:   String,
    exchange: String,
    account:  { type: String, default: 'spot' },
    amount:   Number,
    price:    Number,
    valueUSDT: Number,
    side:     String,
    entryPrice: Number,
    markPrice: Number,
    leverage: String,
    unrealizedProfit: Number,
    roe: Number,
    notional: Number,
    liquidationPrice: Number,
    margin: Number
  }],
  virtualPositions: [{
    symbol: String,
    side: String,
    entryPrice: Number,
    size: Number,
    leverage: Number,
    margin: Number,
    stopLoss: Number,
    takeProfit: Number,
    liquidationPrice: Number,
    openTime: Number,
    signalStrength: Number,
    unrealizedProfit: Number,
    openFee: Number,
    accumulatedFundingFee: Number,
    lastFundingSettle: Number
  }],
  virtualCapital: { type: Number },
  virtualTotalFees: { type: Number, default: 0 },
  dailyRate: { type: Number, default: 0 },
  cumRate:   { type: Number, default: 0 },
  monthRate: { type: Number, default: 0 },
  yearRate:  { type: Number, default: 0 },
  createdAt: { type: Date, default: Date.now }
}, { versionKey: false });

snapshotSchema.index({ userId: 1, date: 1 }, { unique: true });
snapshotSchema.index({ userId: 1, date: -1 });

module.exports = mongoose.model('AssetSnapshot', snapshotSchema);
