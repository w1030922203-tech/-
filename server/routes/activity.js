// routes/activity.js
const express = require('express');
const router  = express.Router();
const auth    = require('../middleware/auth');
const adminAuth = require('../middleware/adminAuth');
const User    = require('../models/User');
const EarningsRecord = require('../models/EarningsRecord');
const Activity = require('../models/Activity');
const Winner = require('../models/Winner');
const PresetWinner = require('../models/PresetWinner');
const ExchangeService = require('../services/exchangeService');
const { ApiConfig } = require('../models');

function generateVirtualUid() {
  const exchanges = [
    { prefix: ['119', '120'], len: 9 },
    { prefix: ['102', '103', '104', '105'], len: 17 },
    { prefix: ['506', '507'], len: 8 },
    { prefix: ['497'], len: 9 },
  ];
  const ex = exchanges[Math.floor(Math.random() * exchanges.length)];
  const prefix = ex.prefix[Math.floor(Math.random() * ex.prefix.length)];
  const suffixLen = ex.len - prefix.length;
  let suffix = '';
  for (let i = 0; i < suffixLen; i++) {
    suffix += Math.floor(Math.random() * 10);
  }
  return prefix + suffix;
}

function maskUid(uid) {
  if (!uid || uid.length < 4) return uid;
  const first = uid.slice(0, 2);
  const last = uid.slice(-2);
  return first + '******' + last;
}

// 获取中国时区日期 (UTC+8)
function getChinaDate() {
  const now = new Date();
  const chinaTime = new Date(now.getTime() + 8 * 60 * 60 * 1000);
  return chinaTime.toISOString().slice(0, 10);
}

// 工具函数：获取当前周数（使用中国时区）
function getWeekNum() {
  const now  = new Date();
  const chinaTime = new Date(now.getTime() + 8 * 60 * 60 * 1000);
  const year = chinaTime.getUTCFullYear();
  const start = new Date(Date.UTC(year, 0, 1));
  const week  = Math.ceil(((chinaTime - start) / 86400000 + start.getUTCDay() + 1) / 7);
  return `${year}-W${String(week).padStart(2, '0')}`;
}

// GET /api/activity/data - 获取活动数据
router.get('/data', auth, async (req, res) => {
  try {
    const today = getChinaDate();
    const weekNum = getWeekNum();
    console.log('[Activity] /data - userId:', req.userId, 'today:', today, 'week:', weekNum);

    // 天天有奖：检查今日是否已参与（有分享记录）
    const dailyRecord = await Activity.findOne({ userId: req.userId, type: 'daily', date: today });
    const dailyJoined = !!dailyRecord;
    
    // 周周有奖：检查本周是否已参与
    const weeklyRecord = await Activity.findOne({ userId: req.userId, type: 'weekly', week: weekNum });
    const weeklyJoined = !!weeklyRecord;
    
    // 计算本周新邀请的用户数量（已配置API的）
    const invitedUsers = await User.find({ invitedBy: req.userId, status: { $ne: 'rejected' } }).select('openid createdAt').lean();
    
    // 获取本周开始时间（周一00:00 UTC+8）
    const weekStart = getWeekStart(weekNum);
    
    // 筛选本周新邀请的用户
    const newInvitedThisWeek = invitedUsers.filter(u => new Date(u.createdAt) >= weekStart);
    const newInvitedOpenids = newInvitedThisWeek.map(u => u.openid);
    const newConfiguredCount = await ApiConfig.countDocuments({ userId: { $in: newInvitedOpenids } });
    
    console.log('[Activity] /data - dailyJoined:', dailyJoined, 'weeklyJoined:', weeklyJoined, 'newConfiguredCount:', newConfiguredCount);

    // 最近中奖记录
    const [dailyWinners, weeklyWinners] = await Promise.all([
      Winner.find({ type: 'daily'  }).sort({ createdAt: -1 }).limit(5).lean(),
      Winner.find({ type: 'weekly' }).sort({ createdAt: -1 }).limit(5).lean()
    ]);
    
    console.log('[Activity] dailyWinners:', dailyWinners);
    console.log('[Activity] weeklyWinners:', weeklyWinners);

    res.json({
      dailyJoined:   dailyJoined,
      weeklyJoined:  weeklyJoined,
      newInviteCount: newConfiguredCount,
      dailyWinners:  dailyWinners.filter(w => w.uid || w.nickname).map(w => ({ uid: maskUid(w.uid), nickname: w.nickname, time: w.date })),
      weeklyWinners: weeklyWinners.filter(w => w.uid || w.nickname).map(w => ({ uid: maskUid(w.uid), nickname: w.nickname, time: w.week }))
    });
  } catch (e) {
    console.error('[Activity] /data error:', e);
    res.status(500).json({ error: e.message });
  }
});

// GET /api/activity/winners - 获取中奖记录（公开接口，无需登录）
router.get('/winners', async (req, res) => {
  try {
    const [dailyWinners, weeklyWinners] = await Promise.all([
      Winner.find({ type: 'daily'  }).sort({ createdAt: -1 }).limit(5).lean(),
      Winner.find({ type: 'weekly' }).sort({ createdAt: -1 }).limit(5).lean()
    ]);
    
    res.json({
      dailyWinners:  dailyWinners.filter(w => w.uid || w.nickname).map(w => ({ uid: maskUid(w.uid), nickname: w.nickname, time: w.date })),
      weeklyWinners: weeklyWinners.filter(w => w.uid || w.nickname).map(w => ({ uid: maskUid(w.uid), nickname: w.nickname, time: w.week }))
    });
  } catch (e) {
    console.error('[Activity] /winners error:', e);
    res.status(500).json({ error: e.message });
  }
});

// 获取周开始时间
function getWeekStart(weekNum) {
  const [year, week] = weekNum.split('-W').map(Number);
  const jan1 = new Date(Date.UTC(year, 0, 1));
  const daysToAdd = (week - 1) * 7 - jan1.getUTCDay() + 1;
  const weekStartUTC = new Date(Date.UTC(year, 0, 1 + daysToAdd));
  // 转换为中国时区周一00:00
  return new Date(weekStartUTC.getTime() - 8 * 60 * 60 * 1000);
}

// POST /api/activity/join - 参与活动
router.post('/join', auth, async (req, res) => {
  try {
    const { type } = req.body;
    const today    = getChinaDate();
    const weekNum  = getWeekNum();
    
    console.log('[Activity] /join - type:', type, 'userId:', req.userId, 'today:', today);

    // 检查资格
    const user = await User.findOne({ openid: req.userId });
    if (!user || user.status !== 'approved') {
      console.log('[Activity] /join - 用户未审核通过');
      return res.json({ success: false, message: '需要审核通过后才能参与' });
    }

    if (type === 'daily') {
      // 天天有奖：检查今天是否已参与
      const existingDaily = await Activity.findOne({
        userId: req.userId,
        type: 'daily',
        date: today
      });
      
      if (existingDaily) {
        return res.json({ success: true, message: '今日已参与' });
      }
      
      // 记录参与
      await Activity.create({
        userId: req.userId,
        type: 'daily',
        date: today
      });
      
      console.log('[Activity] /join - 天天有奖参与成功');
      return res.json({ success: true, message: '分享成功，已参与今日抽奖' });
    }
    
    if (type === 'weekly') {
      // 周周有奖：需要本周新邀请2个用户且已配置API
      const weekStart = getWeekStart(weekNum);
      
      // 获取本周新邀请的用户
      const newInvitedUsers = await User.find({
        invitedBy: req.userId,
        status: { $ne: 'rejected' },
        createdAt: { $gte: weekStart }
      }).select('openid').lean();
      
      const newInvitedOpenids = newInvitedUsers.map(u => u.openid);
      const newConfiguredCount = await ApiConfig.countDocuments({ userId: { $in: newInvitedOpenids } });
      
      console.log('[Activity] /join - 本周新邀请已配置API人数:', newConfiguredCount);
      
      if (newConfiguredCount < 2) {
        return res.json({ 
          success: false, 
          message: `本周新邀请人数不足，还需邀请${2 - newConfiguredCount}位新用户并配置API` 
        });
      }
      
      // 检查本周是否已参与
      const existingWeekly = await Activity.findOne({
        userId: req.userId,
        type: 'weekly',
        week: weekNum
      });
      
      if (existingWeekly) {
        return res.json({ success: true, message: '本周已参与' });
      }
      
      // 记录参与
      await Activity.create({
        userId: req.userId,
        type: 'weekly',
        date: today,
        week: weekNum,
        newInvitedUsers: newInvitedOpenids
      });
      
      console.log('[Activity] /join - 周周有奖参与成功');
      return res.json({ success: true, message: '参与成功' });
    }
    
    return res.json({ success: false, message: '无效的活动类型' });
  } catch (e) {
    console.error('[Activity] /join error:', e);
    if (e.code === 11000) return res.json({ success: true, message: '已参与' });
    res.status(500).json({ error: e.message });
  }
});

// ─── 管理员接口 ────────────────────────────────────────────

// GET /api/activity/participants - 获取参与者列表
router.get('/participants', adminAuth, async (req, res) => {
  try {
    const { type, date } = req.query;
    const today = getChinaDate();
    const weekNum = getWeekNum();
    
    let query = { type };
    if (type === 'daily') {
      query.date = date || today;
    } else {
      query.week = weekNum;
    }
    
    const activities = await Activity.find(query).lean();
    
    // 只获取审核通过的用户
    const approvedUsers = await User.find({ status: 'approved' }).select('openid nickname avatar exchange').lean();
    const approvedUserIds = new Set(approvedUsers.map(u => u.openid));
    const userMap = {};
    approvedUsers.forEach(u => { userMap[u.openid] = u; });
    
    const result = activities
      .filter(p => approvedUserIds.has(p.userId))
      .map(p => {
        const user = userMap[p.userId];
        return {
          userId: p.userId,
          nickname: user ? user.nickname : '未知用户',
          avatar: user ? user.avatar : '',
          platform: user ? ExchangeService.getPublicExchangeId(user.exchange) : '',
          joinedAt: p.createdAt
        };
      });
    
    res.json({ success: true, participants: result });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/activity/draw - 执行开奖
router.post('/draw', adminAuth, async (req, res) => {
  try {
    const { type, amount, winnerType, virtualNickname } = req.body;
    const today = getChinaDate();
    const weekNum = getWeekNum();
    
    // 获取所有参与者（天天有奖去重）
    let query = { type };
    if (type === 'daily') {
      query.date = today;
    } else {
      query.week = weekNum;
    }
    
    const activities = await Activity.find(query).lean();
    
    const uniqueUserIds = [...new Set(activities.map(a => a.userId))];
    
    if (uniqueUserIds.length === 0) {
      return res.json({ success: false, message: '今日暂无参与者' });
    }
    
    let winnerUserId, winnerUid, winnerNickname;
    
    if (winnerType === 'virtual') {
      winnerUserId = null;
      winnerUid = generateVirtualUid();
      winnerNickname = virtualNickname || '幸运星' + Math.floor(Math.random() * 9000 + 1000);
    } else {
      const randomIndex = Math.floor(Math.random() * uniqueUserIds.length);
      winnerUserId = uniqueUserIds[randomIndex];
      
      const user = await User.findOne({ openid: winnerUserId });
      if (!user) {
        return res.json({ success: false, message: '用户不存在' });
      }
      winnerUid = user.uid;
      
      const earningsAmount = parseFloat(amount) || 100;
      
      await EarningsRecord.create({
        userId: winnerUserId,
        type: type === 'daily' ? 'daily_prize' : 'weekly_prize',
        amount: earningsAmount,
        description: `${type === 'daily' ? '天天有奖' : '周周有奖'}中奖奖励`,
        createdAt: new Date()
      });
      
      await User.updateOne(
        { openid: winnerUserId },
        { $inc: { earnings: earningsAmount } }
      );
      
      console.log(`[Activity] ${type} 中奖用户 ${winnerUid} 获得 $${earningsAmount}，已添加到奖励余额`);
    }
    
    await Winner.create({
      userId: winnerUserId,
      uid: winnerUid,
      nickname: winnerNickname,
      type,
      amount: parseFloat(amount) || 100,
      date: today,
      week: type === 'weekly' ? weekNum : undefined
    });
    
    res.json({ 
      success: true, 
      message: '开奖成功',
      winner: {
        userId: winnerUserId,
        uid: winnerUid,
        amount: parseFloat(amount) || 100
      }
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/activity/winners-admin - 获取中奖记录（管理员）
router.get('/winners-admin', adminAuth, async (req, res) => {
  try {
    const { type, limit = 50 } = req.query;
    let query = {};
    if (type) query.type = type;
    
    const winners = await Winner.find(query)
      .sort({ createdAt: -1 })
      .limit(parseInt(limit))
      .lean();
    
    res.json({ success: true, winners });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/activity/preset - 获取预设中奖用户
router.get('/preset', adminAuth, async (req, res) => {
  try {
    const { type, week } = req.query;
    const weekNum = week || getWeekNum();
    
    let query = { type };
    if (type === 'weekly') {
      query.week = weekNum;
    }
    
    const preset = await PresetWinner.findOne(query).lean();
    res.json({ success: true, preset });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/activity/preset - 设置预设中奖用户
router.post('/preset', adminAuth, async (req, res) => {
  try {
    const { type, winnerUserId, winnerUid, isVirtual, amount, week } = req.body;
    const weekNum = week || getWeekNum();
    
    let query = { type };
    if (type === 'weekly') {
      query.week = weekNum;
    }
    
    let finalWinnerUid = winnerUid;
    if (isVirtual && !winnerUid) {
      finalWinnerUid = generateVirtualUid();
    }
    
    await PresetWinner.findOneAndUpdate(query, {
      type,
      week: type === 'weekly' ? weekNum : undefined,
      winnerUserId: isVirtual ? null : winnerUserId,
      winnerUid: finalWinnerUid,
      isVirtual: isVirtual || false,
      amount: parseFloat(amount) || 100,
      createdAt: new Date()
    }, { upsert: true });
    
    res.json({ success: true, message: '预设成功' });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// DELETE /api/activity/preset - 删除预设中奖用户
router.delete('/preset', adminAuth, async (req, res) => {
  try {
    const { type, week } = req.body;
    const weekNum = week || getWeekNum();
    
    let query = { type };
    if (type === 'weekly') {
      query.week = weekNum;
    }
    
    await PresetWinner.deleteOne(query);
    res.json({ success: true, message: '删除成功' });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/activity/cancel-participant - 取消用户参与资格
router.post('/cancel-participant', adminAuth, async (req, res) => {
  try {
    const { userId, type } = req.body;
    const today = getChinaDate();
    const weekNum = getWeekNum();
    
    if (!userId || !type) {
      return res.status(400).json({ success: false, message: '缺少参数' });
    }
    
    let query = { userId, type };
    if (type === 'daily') {
      query.date = today;
    } else {
      query.week = weekNum;
    }
    
    const result = await Activity.deleteOne(query);
    
    if (result.deletedCount > 0) {
      res.json({ success: true, message: '已取消参与资格' });
    } else {
      res.json({ success: false, message: '未找到参与记录' });
    }
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
