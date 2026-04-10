// models/PresetWinner.js
const mongoose = require('mongoose');

const presetWinnerSchema = new mongoose.Schema({
  type: { type: String, enum: ['daily', 'weekly'], required: true },
  week: { type: String },
  winnerUserId: { type: String, default: null },
  winnerUid: { type: String, required: true },
  isVirtual: { type: Boolean, default: false },
  amount: { type: Number, default: 100 },
  createdAt: { type: Date, default: Date.now }
}, { versionKey: false });

presetWinnerSchema.index({ type: 1, week: 1 }, { unique: true });

module.exports = mongoose.model('PresetWinner', presetWinnerSchema);
