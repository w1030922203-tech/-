// routes/apiConfig.js
const express  = require('express');
const router   = express.Router();
const auth     = require('../middleware/auth');
const { ApiConfig } = require('../models/index');
const ExchangeService = require('../services/exchangeService');
const CryptoUtil = require('../utils/crypto');

// 获取已配置的交易所列表（脱敏）
router.get('/list', auth, async (req, res) => {
  try {
    const configs = await ApiConfig.find({ userId: req.userId }).lean();
    const result = {};
    for (const c of configs) {
      result[c.exchange] = {
        apiKey: '••••' + CryptoUtil.decrypt(c.apiKey).slice(-4),
        isValid: c.isValid,
        lastSyncAt: c.lastSyncAt
      };
    }
    res.json({ configs: result });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// 测试连接
router.post('/test', auth, async (req, res) => {
  try {
    const { exchange, apiKey, secretKey, passphrase } = req.body;
    const result = await ExchangeService.testConnection(exchange, apiKey, secretKey, passphrase || '');
    res.json(result);
  } catch (e) {
    res.json({ success: false, message: e.message });
  }
});

// 保存 API 配置
router.post('/save', auth, async (req, res) => {
  try {
    const { exchange, apiKey, secretKey, passphrase } = req.body;

    await ApiConfig.findOneAndUpdate(
      { userId: req.userId, exchange },
      {
        userId: req.userId,
        exchange,
        apiKey:     CryptoUtil.encrypt(apiKey),
        secretKey:  CryptoUtil.encrypt(secretKey),
        passphrase: passphrase ? CryptoUtil.encrypt(passphrase) : '',
        isValid:    true,
        updatedAt:  new Date()
      },
      { upsert: true, new: true }
    );

    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// 删除 API 配置
router.delete('/delete/:exchange', auth, async (req, res) => {
  try {
    await ApiConfig.deleteOne({ userId: req.userId, exchange: req.params.exchange });
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
