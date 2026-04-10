const express = require('express');
const router  = express.Router();
const jwt     = require('jsonwebtoken');
const User    = require('../models/User');
const { RankingRecord } = require('../models/index');

router.post('/auth/telegram', async (req, res) => {
  try {
    const { telegramId, username, firstName, lastName, languageCode, inviter } = req.body;
    
    console.log('[Telegram] 收到认证请求:', { telegramId, username, inviter });

    if (!telegramId) {
      return res.json({ success: false, message: '缺少Telegram ID' });
    }

    let user = await User.findOne({ telegramId });
    
    if (user) {
      console.log('[Telegram] 用户已存在:', user._id);
      const token = jwt.sign({ telegramId }, process.env.JWT_SECRET, { expiresIn: '30d' });
      return res.json({ success: true, token, user });
    }

    const nickname = username || (firstName + ' ' + (lastName || '')).trim() || 'TG_User';
    
    user = await User.create({
      telegramId,
      openid: 'tg_' + telegramId,
      nickname,
      exchange: 'binance',
      status: 'pending',
      invitedBy: inviter || ''
    });
    
    console.log('[Telegram] 新用户创建成功:', user._id);

    const token = jwt.sign({ telegramId }, process.env.JWT_SECRET, { expiresIn: '30d' });
    res.json({ success: true, token, user, needApproval: true });

  } catch (e) {
    console.error('[Telegram] auth error:', e.message);
    res.status(500).json({ success: false, message: '服务器错误' });
  }
});

router.post('/register', async (req, res) => {
  try {
    const { telegramId, uid, nickname, platform, inviter } = req.body;
    
    console.log('[Telegram] 收到注册请求:', { telegramId, uid, nickname, platform, inviter });

    if (!telegramId) return res.json({ success: false, message: '缺少Telegram ID' });
    if (!uid) return res.json({ success: false, message: '请填写UID' });
    if (!nickname) return res.json({ success: false, message: '请填写昵称' });
    if (!platform) return res.json({ success: false, message: '请选择平台' });

    let user = await User.findOne({ telegramId });
    
    if (user) {
      if (user.status === 'rejected') {
        console.log('[Telegram] 用户审核未通过，允许重新注册:', telegramId);
        user.uid = uid.trim();
        user.nickname = nickname.trim();
        user.exchange = platform;
        user.status = 'approved';
        user.approvedAt = new Date();
        user.rejectReason = '';
        if (inviter) user.invitedBy = inviter;
        await user.save();
        console.log('[Telegram] 用户信息已更新，已自动审核通过:', user._id);
      } else {
        console.log('[Telegram] 用户已存在，直接登录:', telegramId);
      }
      const token = jwt.sign({ telegramId }, process.env.JWT_SECRET, { expiresIn: '30d' });
      return res.json({ success: true, token, user });
    }

    user = await User.create({
      telegramId,
      openid: 'tg_' + telegramId,
      uid: uid.trim(),
      nickname: nickname.trim(),
      exchange: platform,
      invitedBy: inviter || '',
      status: 'approved',
      approvedAt: new Date()
    });
    console.log('[Telegram] 新用户创建成功，已自动审核通过:', user._id);

    const token = jwt.sign({ telegramId }, process.env.JWT_SECRET, { expiresIn: '30d' });
    res.json({ success: true, token, user, needApproval: true });

  } catch (e) {
    console.error('[Telegram] register error:', e.message);
    res.status(500).json({ success: false, message: '服务器错误' });
  }
});

router.get('/status', async (req, res) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: '未授权' });
    }
    
    const token = authHeader.split(' ')[1];
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const telegramId = decoded.telegramId || decoded.openid;
    
    const user = await User.findOne({ 
      $or: [{ telegramId }, { openid: telegramId }] 
    });
    
    if (!user) return res.status(404).json({ error: '用户不存在' });
    res.json({ user });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/ref-links', async (req, res) => {
  try {
    const RefLink = require('../models/RefLink');
    const links = await RefLink.find().lean();
    const map = {};
    links.forEach(l => { map[l.exchange] = l; });
    res.json(map);
  } catch(e) { 
    console.error('[Telegram] ref-links error:', e);
    res.json({});
  }
});

router.get('/invite-code', async (req, res) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: '未授权' });
    }
    
    const token = authHeader.split(' ')[1];
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const telegramId = decoded.telegramId || decoded.openid;
    
    const user = await User.findOne({ 
      $or: [{ telegramId }, { openid: telegramId }] 
    });
    
    if (!user) return res.status(404).json({ error: '用户不存在' });
    
    let inviteCode = user.inviteCode;
    if (!inviteCode) {
      inviteCode = 'TG' + (user.telegramId || user.openid).toString().slice(-6).toUpperCase();
      user.inviteCode = inviteCode;
      await user.save();
    }
    
    res.json({ 
      success: true, 
      inviteCode,
      inviteLink: `https://t.me/your_bot?start=${inviteCode}`,
      inviteCount: user.inviteCount || 0
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/chart-data/:userId', async (req, res) => {
  try {
    const { userId } = req.params;
    const { period = 'month' } = req.query;
    
    const AssetSnapshot = require('../models/AssetSnapshot');
    const dayjs = require('dayjs');
    
    const today = dayjs().format('YYYY-MM-DD');
    let startDate;
    
    if (period === 'month') {
      startDate = dayjs().startOf('month').format('YYYY-MM-DD');
    } else if (period === 'year') {
      startDate = dayjs().startOf('year').format('YYYY-MM-DD');
    } else {
      startDate = dayjs().subtract(30, 'day').format('YYYY-MM-DD');
    }
    
    const snapshots = await AssetSnapshot.find({ 
      userId, 
      date: { $gte: startDate, $lte: today } 
    }).sort({ date: 1 }).lean();
    
    const chartData = snapshots
      .filter(s => s.date && s.date !== 'INITIAL')
      .map(s => ({
        date: s.date,
        label: s.date.slice(5),
        rate: parseFloat(s.cumRate || 0).toFixed(2),
        assets: s.totalAssets
      }));
    
    res.json({ success: true, chartData });
  } catch (e) {
    console.error('[Telegram] chart-data error:', e);
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
