const mongoose = require('mongoose');

// 用户的平台 API Key（加密存储）
const apiConfigSchema = new mongoose.Schema({
  userId:     { type: String, required: true },
  exchange:   { type: String, required: true },
  apiKey:     { type: String, required: true },     // AES 加密存储
  secretKey:  { type: String, required: true },     // AES 加密存储
  passphrase: { type: String, default: '' },        // AES 加密存储
  isValid:    { type: Boolean, default: true },     // 最近一次测试是否有效
  lastSyncAt: { type: Date },
  updatedAt:  { type: Date, default: Date.now }
}, { versionKey: false });

apiConfigSchema.index({ userId: 1, exchange: 1 }, { unique: true });

module.exports.ApiConfig = mongoose.model('ApiConfig', apiConfigSchema);

// ===== 排名记录 =====
// 每次快照后更新，记录各榜单维度的收益率

const rankingRecordSchema = new mongoose.Schema({
  userId:       { type: String, required: true, unique: true },
  nickname:     { type: String },
  avatar:       { type: String, default: '' },
  exchange:     { type: String },
  hasFutures:   { type: Boolean, default: false },

  monthRate:    { type: Number, default: 0 },
  monthDays:    { type: Number, default: 0 },
  monthBaseAssets: { type: Number, default: 0 },

  yearRate:     { type: Number, default: 0 },
  yearDays:     { type: Number, default: 0 },
  yearBaseAssets:  { type: Number, default: 0 },

  totalRate:    { type: Number, default: 0 },
  totalDays:    { type: Number, default: 0 },
  totalBaseAssets: { type: Number, default: 0 },

  totalAssets:  { type: Number, default: 0 },
  profitAmount: { type: Number, default: 0 },
  updatedAt:    { type: Date, default: Date.now }
}, { versionKey: false });

module.exports.RankingRecord = mongoose.model('RankingRecord', rankingRecordSchema);

// ===== 资产快照 =====
const AssetSnapshot = require('./AssetSnapshot');
module.exports.AssetSnapshot = AssetSnapshot;
