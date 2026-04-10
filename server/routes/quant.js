const express = require('express');
const router = express.Router();
const VirtualUserService = require('../services/virtualUserService');
const QuantMonitor = require('../services/quantScheduler');
const SnapshotService = require('../services/snapshotService');

router.get('/status', (req, res) => {
  try {
    const status = QuantMonitor.getStatus();
    res.json({
      success: true,
      data: status
    });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

router.get('/users', (req, res) => {
  try {
    const users = VirtualUserService.getAllVirtualUsers();
    res.json({
      success: true,
      data: users
    });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

router.get('/user/:userId', async (req, res) => {
  try {
    const { userId } = req.params;
    const info = await VirtualUserService.getStrategyInfo(userId);
    const assets = await VirtualUserService.getVirtualUserAssets(userId);
    
    res.json({
      success: true,
      data: {
        info,
        assets
      }
    });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

router.get('/holdings/:userId', async (req, res) => {
  try {
    const { userId } = req.params;
    const holdings = await VirtualUserService.getVirtualUserHoldings(userId);
    
    res.json({
      success: true,
      data: holdings
    });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

router.post('/execute', async (req, res) => {
  try {
    await QuantMonitor.executeNow();
    res.json({
      success: true,
      message: '量化策略执行完成'
    });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

router.post('/start', async (req, res) => {
  try {
    await QuantMonitor.start();
    res.json({
      success: true,
      message: '量化监控已启动'
    });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

router.post('/stop', (req, res) => {
  try {
    QuantMonitor.stop();
    res.json({
      success: true,
      message: '量化监控已停止'
    });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

router.post('/interval', (req, res) => {
  try {
    const { interval } = req.body;
    if (!interval || interval < 10000) {
      return res.status(400).json({ success: false, error: '间隔时间不能小于10秒' });
    }
    QuantMonitor.setCheckInterval(interval);
    res.json({
      success: true,
      message: `检查间隔已设置为 ${interval / 1000} 秒`
    });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

router.post('/init', async (req, res) => {
  try {
    await VirtualUserService.init();
    res.json({
      success: true,
      message: '虚拟用户初始化完成'
    });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

router.post('/snapshot/:userId', async (req, res) => {
  try {
    const { userId } = req.params;
    const snapshot = await SnapshotService.takeUserHourlySnapshot(userId);
    res.json({
      success: true,
      data: snapshot
    });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

router.post('/snapshot-all', async (req, res) => {
  try {
    await SnapshotService.takeAllHourlySnapshots();
    res.json({
      success: true,
      message: '所有用户快照完成'
    });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

module.exports = router;
