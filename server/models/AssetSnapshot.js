const mongoose = require('mongoose');

const snapshotSchema = new mongoose.Schema({
  userId:      { type: String, required: true },
  date:        { type: String, required: true },
  totalAssets: { type: Number, required: true },
  totalCost:   { type: Number, default: 0 },
  holdings: [{
    symbol:   String,
    exchange: String,
    account:  { type: String, default: 'spot' },  // spot | futures | earn
    amount:   Number,
    price:    Number,
    value:    Number
  }],
  dailyRate: { type: Number, default: 0 },
  cumRate:   { type: Number, default: 0 },
  monthRate: { type: Number, default: 0 },
  yearRate:  { type: Number, default: 0 },
  createdAt: { type: Date, default: Date.now }
}, { versionKey: false });

snapshotSchema.index({ userId: 1, date: 1 }, { unique: true });
snapshotSchema.index({ userId: 1, date: -1 });

module.exports = mongoose.model('AssetSnapshot', snapshotSchema);
