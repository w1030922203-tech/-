// models/Winner.js
const mongoose = require('mongoose');

const winnerSchema = new mongoose.Schema({
  userId:    String,
  nickname:  String,
  type:      String,
  amount:    Number,
  date:      String,
  week:      String,
  createdAt: { type: Date, default: Date.now }
}, { versionKey: false });

module.exports = mongoose.model('Winner', winnerSchema);
