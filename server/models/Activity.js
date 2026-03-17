// models/Activity.js
const mongoose = require('mongoose');

const activitySchema = new mongoose.Schema({
  userId:    { type: String, required: true },
  type:      { type: String, enum: ['daily', 'weekly'], required: true },
  date:      { type: String, required: true },   // YYYY-MM-DD
  week:      { type: String },                   // YYYY-WW
  createdAt: { type: Date, default: Date.now }
}, { versionKey: false });

activitySchema.index({ userId: 1, type: 1, date: 1 }, { unique: true });

module.exports = mongoose.model('Activity', activitySchema);
