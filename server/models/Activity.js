// models/Activity.js
const mongoose = require('mongoose');

const activitySchema = new mongoose.Schema({
  userId:    { type: String, required: true },
  type:      { type: String, enum: ['daily', 'weekly'], required: true },
  date:      { type: String, required: true },   // YYYY-MM-DD
  week:      { type: String },                   // YYYY-WW
  
  // 周周有奖：记录本周新邀请的用户openid列表
  newInvitedUsers: [{ type: String }],
  
  createdAt: { type: Date, default: Date.now }
}, { versionKey: false });

// 天天有奖：同一用户同一天只能有一条记录
activitySchema.index({ userId: 1, type: 1, date: 1 }, { unique: true, partialFilterExpression: { type: 'daily' } });

// 周周有奖：同一用户同一周只能有一条记录
activitySchema.index({ userId: 1, type: 1, week: 1 }, { unique: true, partialFilterExpression: { type: 'weekly' } });

module.exports = mongoose.model('Activity', activitySchema);
