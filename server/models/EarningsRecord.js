// models/EarningsRecord.js
const mongoose = require('mongoose');

const earningsRecordSchema = new mongoose.Schema({
  userId: { type: String, required: true },
  type: { type: String, required: true }, // 'activity', 'commission', etc.
  amount: { type: Number, required: true },
  description: { type: String, required: true },
  createdAt: { type: Date, default: Date.now }
}, { versionKey: false });

earningsRecordSchema.index({ userId: 1, createdAt: -1 });

module.exports = mongoose.model('EarningsRecord', earningsRecordSchema);
