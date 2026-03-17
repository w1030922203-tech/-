// models/PresetWinner.js
const mongoose = require('mongoose');

const presetWinnerSchema = new mongoose.Schema({
  type: { type: String, enum: ['daily', 'weekly'], required: true },
  week: { type: String },  // 周周有奖需要
  winnerUserId: { type: String, default: null },  // 预设用户ID，null表示虚拟用户
  winnerNickname: { type: String, required: true },  // 预设中奖者昵称
  isVirtual: { type: Boolean, default: false },  // 是否是虚拟用户
  amount: { type: Number, default: 100 },  // 奖金金额
  createdAt: { type: Date, default: Date.now }
}, { versionKey: false });

presetWinnerSchema.index({ type: 1, week: 1 }, { unique: true });

module.exports = mongoose.model('PresetWinner', presetWinnerSchema);
