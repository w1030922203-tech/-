// models/RefLink.js
const mongoose = require('mongoose');

const refLinkSchema = new mongoose.Schema({
  exchange: { type: String, required: true },
  url: { type: String, default: '' },
  code: { type: String, default: '' },
  updatedAt: { type: Date, default: Date.now }
}, { versionKey: false });

refLinkSchema.index({ exchange: 1 }, { unique: true });

module.exports = mongoose.model('RefLink', refLinkSchema);
