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

// GET /api/activity/data - 获取活动数据
router.get('/data', auth, async (req, res) => {
  try {
    const today = new Date().toISOString().slice(0, 10);
    const weekNum = getWeekNum();

    // 当前用户今日/本周是否已参与
    const [dailyRecord, weeklyRecord] = await Promise.all([
      Activity.findOne({ userId: req.userId, type: 'daily',  date: today }),
      Activity.findOne({ userId: req.userId, type: 'weekly', week: weekNum })
    ]);

    // 邀请人数
    const inviteCount = await User.countDocuments({ invitedBy: req.userId, status: { $ne: 'rejected' } });

    // 最近中奖记录
    const [dailyWinners, weeklyWinners] = await Promise.all([
      Winner.find({ type: 'daily'  }).sort({ createdAt: -1 }).limit(5).lean(),
      Winner.find({ type: 'weekly' }).sort({ createdAt: -1 }).limit(5).lean()
    ]);

    res.json({
      dailyJoined:   !!dailyRecord,
      weeklyJoined:  !!weeklyRecord,
      inviteCount,
      dailyWinners:  dailyWinners.map(w => ({ nickname: w.nickname, time: w.date })),
      weeklyWinners: weeklyWinners.map(w => ({ nickname: w.nickname, time: w.week }))
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/activity/join - 参与活动
router.post('/join', auth, async (req, res) => {
  try {
    const { type } = req.body;
    const today    = new Date().toISOString().slice(0, 10);
    const weekNum  = getWeekNum();

    // 检查资格
    const user = await User.findOne({ openid: req.userId });
    if (!user || user.status !== 'approved') {
      return res.json({ success: false, message: '需要审核通过后才能参与' });
    }

    if (type === 'weekly') {
      const inviteCount = await User.countDocuments({ invitedBy: req.userId, status: { $ne: 'rejected' } });
      if (inviteCount < 2) {
        return res.json({ success: false, message: `邀请人数不足，当前${inviteCount}/2人` });
      }
    }

    // 记录参与（upsert 防重复）
    await Activity.findOneAndUpdate(
      { userId: req.userId, type, date: today, week: type === 'weekly' ? weekNum : undefined },
      { userId: req.userId, type, date: today, week: weekNum },
      { upsert: true }
    );

    res.json({ success: true });
  } catch (e) {
    if (e.code === 11000) return res.json({ success: true, message: '已参与' });
    res.status(500).json({ error: e.message });
  }
});

// 工具函数：获取当前周数
function getWeekNum() {
  const now  = new Date();
  const year = now.getFullYear();
  const start = new Date(year, 0, 1);
  const week  = Math.ceil(((now - start) / 86400000 + start.getDay() + 1) / 7);
  return `${year}-W${String(week).padStart(2, '0')}`;
}

// ─── 管理员接口 ────────────────────────────────────────────

// GET /api/activity/participants - 获取参与者列表
router.get('/participants', adminAuth, async (req, res) => {
  try {
    const { type, date } = req.query;
    const today = new Date().toISOString().slice(0, 10);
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
          exchange: user ? user.exchange : '',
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
    const today = new Date().toISOString().slice(0, 10);
    const weekNum = getWeekNum();
    
    // 获取所有参与者
    let query = { type };
    if (type === 'daily') {
      query.date = today;
    } else {
      query.week = weekNum;
    }
    
    const participants = await Activity.find(query).lean();
    
    if (participants.length === 0) {
      return res.json({ success: false, message: '今日暂无参与者' });
    }
    
    let winnerUserId, winnerNickname;
    
    if (winnerType === 'virtual') {
      // 虚拟用户中奖
      winnerUserId = null;
      winnerNickname = virtualNickname || `幸运用户${Date.now().toString().slice(-4)}`;
    } else {
      // 随机抽取真实用户
      const randomIndex = Math.floor(Math.random() * participants.length);
      winnerUserId = participants[randomIndex].userId;
      
      // 获取用户信息
      const user = await User.findOne({ openid: winnerUserId });
      if (!user) {
        return res.json({ success: false, message: '用户不存在' });
      }
      winnerNickname = user.nickname;
      
      // 如果是真实用户，添加收益到股东收益
      const earningsAmount = parseFloat(amount) || 100; // 默认 100U
      await EarningsRecord.create({
        userId: winnerUserId,
        type: 'activity',
        amount: earningsAmount,
        description: `${type === 'daily' ? '天天有奖' : '周周有奖'}中奖奖励`,
        createdAt: new Date()
      });
    }
    
    // 记录中奖信息
    await Winner.create({
      userId: winnerUserId,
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
        nickname: winnerNickname,
        amount: parseFloat(amount) || 100
      }
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/activity/winners - 获取中奖记录
router.get('/winners', adminAuth, async (req, res) => {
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
    const { type, winnerUserId, winnerNickname, isVirtual, amount, week } = req.body;
    const weekNum = week || getWeekNum();
    
    let query = { type };
    if (type === 'weekly') {
      query.week = weekNum;
    }
    
    await PresetWinner.findOneAndUpdate(query, {
      type,
      week: type === 'weekly' ? weekNum : undefined,
      winnerUserId: isVirtual ? null : winnerUserId,
      winnerNickname,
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

module.exports = router;
