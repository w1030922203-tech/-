// routes/apiConfig.js
const express  = require('express');
const router   = express.Router();
const auth     = require('../middleware/auth');
const { ApiConfig } = require('../models/index');
const ExchangeService = require('../services/exchangeService');
const CryptoUtil = require('../utils/crypto');
const SnapshotService = require('../services/snapshotService');

// 获取已配置的平台列表（脱敏）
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
    const { platform, exchange, apiKey, secretKey, passphrase } = req.body;
    const exchangeValue = platform || exchange;
    const result = await ExchangeService.testConnection(exchangeValue, apiKey, secretKey, passphrase || '');
    res.json(result);
  } catch (e) {
    res.json({ success: false, message: e.message });
  }
});

// 保存 API 配置
router.post('/save', auth, async (req, res) => {
  try {
    const { platform, exchange, apiKey, secretKey, passphrase } = req.body;
    const exchangeValue = platform || exchange;

    if (!exchangeValue) {
      return res.json({ success: false, message: '请选择平台' });
    }

    // 先测试连接
    console.log(`[ApiConfig] 测试 ${exchangeValue} API 连接...`);
    const testResult = await ExchangeService.testConnection(exchangeValue, apiKey, secretKey, passphrase || '');
    
    if (!testResult.success) {
      console.log(`[ApiConfig] ${exchangeValue} API 测试失败:`, testResult.message);
      return res.json({ 
        success: false, 
        message: testResult.message || 'API 连接失败，请检查密钥是否正确' 
      });
    }

    console.log(`[ApiConfig] ${exchangeValue} API 测试成功，保存配置...`);

    await ApiConfig.findOneAndUpdate(
      { userId: req.userId, exchange: exchangeValue },
      {
        userId: req.userId,
        exchange: exchangeValue,
        apiKey:     CryptoUtil.encrypt(apiKey),
        secretKey:  CryptoUtil.encrypt(secretKey),
        passphrase: passphrase ? CryptoUtil.encrypt(passphrase) : '',
        isValid:    true,
        updatedAt:  new Date()
      },
      { upsert: true, new: true }
    );

    console.log(`[ApiConfig] 用户 ${req.userId} ${exchangeValue} API 配置已保存`);

    res.json({ success: true, message: 'API 配置保存成功' });
  } catch (e) {
    console.error('[ApiConfig] save error:', e);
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
