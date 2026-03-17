const express = require('express');
const router  = express.Router();
const auth    = require('../middleware/auth');
const jwt     = require('jsonwebtoken');
const RankingService = require('../services/rankingService');
const { RankingRecord } = require('../models/index');

// GET /api/ranking/top3  — 直接从数据库读取实时数据（由 /assets/realtime 更新）
router.get('/top3', async (req, res) => {
  try {
    const result = await RankingService.getTop3();
    res.json(result);
  } catch(e) { res.status(500).json({error:e.message}); }
});

// GET /api/ranking/list  — 获取所有用户的实时数据（与 /api/assets/realtime 使用相同的计算逻辑）
router.get('/list', async (req, res) => {
  try {
    const { period='month', page=1, limit=20 } = req.query;
    let myUserId = null;
    try { const t=(req.headers.authorization||'').replace('Bearer ',''); if(t) myUserId=jwt.verify(t,process.env.JWT_SECRET).openid; } catch(e){}
    
    const result = await RankingService.getRankingList(period, parseInt(page), parseInt(limit), myUserId);
    res.json(result);
  } catch(e) { res.status(500).json({error:e.message}); }
});

// GET /api/ranking/realtime-list  — 获取所有用户的实时数据（直接调用 /api/assets/realtime 的逻辑）
router.get('/realtime-list', async (req, res) => {
  try {
    const { period='month' } = req.query;
    const rateField = `${period}Rate`;
    const daysField = `${period}Days`;
    const minDays = period==='month'?25:period==='year'?250:0;
    
    // 获取当前登录用户 ID
    let myUserId = null;
    try { 
      const t = (req.headers.authorization || '').replace('Bearer ', ''); 
      if (t) myUserId = jwt.verify(t, process.env.JWT_SECRET).openid; 
    } catch (e) {}
    
    // 获取所有已审核通过的用户
    const User = require('../models/User');
    const approvedUsers = await User.find({ status: 'approved' }).select('openid nickname avatar').lean();
    
    // 为每个用户获取实时数据（从 RankingRecord 读取，由 /api/assets/realtime 更新）
    const allUserData = [];
    for (const user of approvedUsers) {
      try {
        const record = await RankingRecord.findOne({ userId: user.openid }).lean();
        if (record && record.totalAssets > 0) {
          allUserData.push({
            userId: user.openid,
            nickname: user.nickname,
            avatar: user.avatar,
            totalAssets: record.totalAssets,
            rate: record[rateField] || 0,
            days: record[daysField] || 0,
            qualified: record[daysField] >= minDays,
            isMe: user.openid === myUserId,
            monthRate: record.monthRate || 0,
            yearRate: record.yearRate || 0,
            totalRate: record.totalRate || 0
          });
        }
      } catch (e) {
        console.error(`[Ranking] 获取用户 ${user.openid} 实时数据失败:`, e.message);
      }
    }
    
    // 按收益率排序
    allUserData.sort((a, b) => (b.rate || 0) - (a.rate || 0));
    
    console.log('[Ranking] 排序后的数据:', allUserData);
    
    // 添加排名
    const listWithRank = allUserData.map((item, index) => ({
      ...item,
      rank: index + 1
    }));
    
    console.log('[Ranking] 返回给前端的数据:', listWithRank);
    
    res.json({ list: listWithRank, total: listWithRank.length });
  } catch(e) { res.status(500).json({error:e.message}); }
});

// GET /api/ranking/my-rank  — 获取我的排名（从数据库读取）
router.get('/my-rank', auth, async (req, res) => {
  try {
    const { period='month' } = req.query;
    const result = await RankingService.getMyRank(req.userId, period);
    res.json(result);
  } catch(e) { res.status(500).json({error:e.message}); }
});

module.exports = router;
