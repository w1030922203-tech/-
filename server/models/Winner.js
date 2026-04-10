// models/Winner.js
const mongoose = require('mongoose');

const winnerSchema = new mongoose.Schema({
  userId:    String,
  uid:       { type: String, required: true },
  nickname:  { type: String, required: true },
  type:      { type: String, required: true },
  amount:    { type: Number, required: true },
  date:      { type: String, required: true },
  week:      String,
  createdAt: { type: Date, default: Date.now }
}, { versionKey: false });

module.exports = mongoose.model('Winner', winnerSchema);
