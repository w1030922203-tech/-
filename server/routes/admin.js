// routes/admin.js
const express = require('express');
const router  = express.Router();
const User    = require('../models/User');
const { RankingRecord } = require('../models/index');
const ExchangeService = require('../services/exchangeService');

function adminAuth(req, res, next) {
  const token = req.headers['x-admin-token'];
  const adminPassword = process.env.ADMIN_PASSWORD || 'admin123';
  const adminTokenExpected = process.env.ADMIN_TOKEN || 'admin_session_token_123456789';
  
  if (!token || (token !== adminPassword && token !== adminTokenExpected)) {
    return res.status(401).json({ error: '无权限' });
  }
  next();
}

// POST /api/admin/login
router.post('/login', (req, res) => {
  const { password } = req.body;
  if (password === process.env.ADMIN_PASSWORD) {
    res.json({ success: true, adminToken: process.env.ADMIN_TOKEN });
  } else {
    res.status(401).json({ success: false, message: '密码错误' });
  }
});

// GET /api/admin/users
router.get('/users', adminAuth, async (req, res) => {
  try {
    const { status, search } = req.query;
    const query = status ? { status } : {};
    
    // 搜索功能：支持昵称、UID、平台
    if (search) {
      const searchRegex = new RegExp(search, 'i');
      query.$or = [
        { nickname: searchRegex },
        { uid: searchRegex },
        { exchange: searchRegex }
      ];
    }
    
    const users   = await User.find(query).sort({ createdAt: -1 }).lean();
    const records = await RankingRecord.find().lean();
    const rMap    = {};
    records.forEach(r => { rMap[r.userId] = r; });

    // 获取所有用户的邀请关系
    const allUsers = await User.find().select('openid nickname invitedBy').lean();
    const userMap = {};
    allUsers.forEach(u => { userMap[u.openid] = u; });

    res.json({
      users: users.map(u => ({
        userId:     u.openid,
        nickname:   u.nickname,
        uid:        u.uid,
        platform:   ExchangeService.getPublicExchangeId(u.exchange),
        status:     u.status,
        rejectReason: u.rejectReason,
        isAdmin:    u.isAdmin,
        invitedBy:  u.invitedBy,
        inviterNickname: userMap[u.invitedBy] ? userMap[u.invitedBy].nickname : '',
        referralValid: u.referralValid !== false,
        earnings:   u.earnings || 0,
        totalPoints: rMap[u.openid]?.totalAssets || 0,
        monthRate:   rMap[u.openid]?.monthRate   || 0,
        createdAt:  u.createdAt?.toISOString().slice(0, 10)
      }))
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/admin/stats
router.get('/stats', adminAuth, async (req, res) => {
  try {
    const [total, pending, approved, rejected] = await Promise.all([
      User.countDocuments(),
      User.countDocuments({ status: 'pending'  }),
      User.countDocuments({ status: 'approved' }),
      User.countDocuments({ status: 'rejected' })
    ]);
    res.json({ total, pending, approved, rejected });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/admin/review —— 审核通过/拒绝
router.post('/review', adminAuth, async (req, res) => {
  try {
    const { userId, action, rejectReason } = req.body;
    if (!userId || !action) return res.status(400).json({ error: '参数缺失' });

    const update = action === 'approve'
      ? { status: 'approved', approvedAt: new Date(), rejectReason: '' }
      : { status: 'rejected', rejectReason: rejectReason || '未通过专属链接注册' };

    const user = await User.findOneAndUpdate({ openid: userId }, update, { new: true });
    if (!user) return res.status(404).json({ error: '用户不存在' });

    res.json({ success: true, user });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/admin/earnings —— 设置用户收益余额
router.post('/earnings', adminAuth, async (req, res) => {
  try {
    const { userId, amount } = req.body;
    if (isNaN(parseFloat(amount))) return res.status(400).json({ error: '金额无效' });

    await User.updateOne({ openid: userId }, { earnings: parseFloat(amount) });
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/admin/set-winner —— 设置中奖记录
router.post('/set-winner', adminAuth, async (req, res) => {
  try {
    const { userId, type, amount } = req.body;
    const mongoose = require('mongoose');

    const Winner = mongoose.models.Winner || mongoose.model('Winner', new mongoose.Schema({
      userId: String, nickname: String, type: String,
      amount: Number, date: String, week: String,
      createdAt: { type: Date, default: Date.now }
    }));

    const user = await User.findOne({ openid: userId });
    if (!user) return res.status(404).json({ error: '用户不存在' });

    const today   = new Date().toISOString().slice(0, 10);
    const weekNum = getWeekNum();

    await Winner.create({
      userId, uid: user.uid, nickname: user.nickname, type, amount: parseFloat(amount),
      date: today, week: weekNum
    });

    // 同时增加用户收益
    await User.updateOne({ openid: userId }, { $inc: { earnings: parseFloat(amount) } });

    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/admin/set-admin —— 设置/取消管理员
router.post('/set-admin', adminAuth, async (req, res) => {
  try {
    const { userId, isAdmin } = req.body;
    await User.updateOne({ openid: userId }, { isAdmin: !!isAdmin });
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

function getWeekNum() {
  const now   = new Date();
  const year  = now.getFullYear();
  const start = new Date(year, 0, 1);
  const week  = Math.ceil(((now - start) / 86400000 + start.getDay() + 1) / 7);
  return `${year}-W${String(week).padStart(2, '0')}`;
}

// ===== 交易员管理 =====
const TraderSyncService = require('../services/traderSyncService');

// 获取所有交易员
router.get('/traders', adminAuth, async (req, res) => {
  try {
    const traders = await TraderSyncService.getAllTraders();
    res.json({ success: true, traders });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// 添加交易员
router.post('/traders', adminAuth, async (req, res) => {
  try {
    const trader = await TraderSyncService.addTrader(req.body);
    res.json({ success: true, trader });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// 更新交易员持仓
router.post('/traders/:traderId/positions', adminAuth, async (req, res) => {
  try {
    const { positions, stats } = req.body;
    const result = await TraderSyncService.updateTraderPositions(req.params.traderId, positions, stats);
    res.json({ success: true, ...result });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// 删除交易员
router.delete('/traders/:traderId', adminAuth, async (req, res) => {
  try {
    await TraderSyncService.deleteTrader(req.params.traderId);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// 切换同步状态
router.post('/traders/:traderId/toggle-sync', adminAuth, async (req, res) => {
  try {
    const { enabled } = req.body;
    await TraderSyncService.toggleSync(req.params.traderId, enabled);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

const TraderCrawlerService = require('../services/traderCrawlerService');

router.post('/traders/auto-sync', adminAuth, async (req, res) => {
  try {
    const { limit = 20, force = false } = req.body;
    const result = await TraderCrawlerService.runFullSync(limit, force);
    res.json({ success: true, ...result });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.post('/traders/sync-positions', adminAuth, async (req, res) => {
  try {
    const result = await TraderCrawlerService.syncAllTraderPositions();
    res.json({ success: true, ...result });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ===== 推荐链接管理 =====
const RefLink = require('../models/RefLink');

// 管理员接口：获取/保存推荐链接
router.get('/ref-links', adminAuth, async(req,res)=>{
  try { res.json(await RefLink.find().lean()); } catch(e){ res.status(500).json({error:e.message}); }
});
router.post('/ref-links', adminAuth, async(req,res)=>{
  try {
    const {exchange,url,code}=req.body;
    await RefLink.findOneAndUpdate({exchange},{exchange,url,code,updatedAt:new Date()},{upsert:true});
    res.json({success:true});
  } catch(e){ res.status(500).json({error:e.message}); }
});

// ===== 违禁词管理 =====
router.get('/banned-words', adminAuth, async(req,res)=>{
  try {
    const BannedWord=mongoose.models.BannedWord;
    if(!BannedWord) return res.json([]);
    res.json(await BannedWord.find().lean());
  } catch(e){ res.status(500).json({error:e.message}); }
});
router.post('/banned-words', adminAuth, async(req,res)=>{
  try {
    const mongoose=require('mongoose');
    const schema=new mongoose.Schema({word:String,addedAt:{type:Date,default:Date.now}},{versionKey:false});
    const BannedWord=mongoose.models.BannedWord||mongoose.model('BannedWord',schema);
    await BannedWord.create({word:req.body.word});
    res.json({success:true});
  } catch(e){ res.status(500).json({error:e.message}); }
});
router.delete('/banned-words/:id', adminAuth, async(req,res)=>{
  try {
    const BannedWord=mongoose.models.BannedWord;
    if(BannedWord) await BannedWord.findByIdAndDelete(req.params.id);
    res.json({success:true});
  } catch(e){ res.status(500).json({error:e.message}); }
});

// ===== 留言审核（图文） =====
router.get('/pending-comments', adminAuth, async(req,res)=>{
  try {
    const Comment=mongoose.models.Comment;
    if(!Comment) return res.json([]);
    res.json(await Comment.find({status:'pending'}).sort({createdAt:-1}).lean());
  } catch(e){ res.status(500).json({error:e.message}); }
});
router.post('/review-comment', adminAuth, async(req,res)=>{
  try {
    const {id,action}=req.body;
    const Comment=mongoose.models.Comment;
    if(!Comment) return res.json({success:false});
    await Comment.findByIdAndUpdate(id,{status:action==='approve'?'visible':'hidden'});
    res.json({success:true});
  } catch(e){ res.status(500).json({error:e.message}); }
});

// ===== 兑换审核 =====
const {Exchange}=require('./partner');
router.get('/exchanges', adminAuth, async(req,res)=>{
  try {
    const {status='pending'}=req.query;
    const exchanges=await Exchange.find({status}).sort({createdAt:-1}).lean();
    const users=await User.find({openid:{$in:exchanges.map(e=>e.userId)}}).lean();
    const uMap={}; users.forEach(u=>uMap[u.openid]=u);
    res.json(exchanges.map(e=>({...e, nickname:uMap[e.userId]?.nickname||'未知用户', platform:ExchangeService.getPublicExchangeId(uMap[e.userId]?.exchange||''), uid:uMap[e.userId]?.uid||''})));
  } catch(e){ res.status(500).json({error:e.message}); }
});
router.post('/exchange-review', adminAuth, async(req,res)=>{
  try {
    const {id,action,rejectReason}=req.body;
    const ex=await Exchange.findById(id);
    if(!ex) return res.status(404).json({error:'不存在'});
    if(action==='approve'){
      await Exchange.findByIdAndUpdate(id,{status:'approved',processedAt:new Date()});
      await User.updateOne({openid:ex.userId},{$inc:{earnings:-ex.amount}});
    } else {
      await Exchange.findByIdAndUpdate(id,{status:'rejected',rejectReason:rejectReason||'',processedAt:new Date()});
    }
    res.json({success:true});
  } catch(e){ res.status(500).json({error:e.message}); }
});

// ===== 分红计算（批量给用户增加收益） =====
router.post('/add-bonus', adminAuth, async(req,res)=>{
  try {
    const {userId,amount,reason}=req.body;
    if(userId==='all'){
      // 给所有已审核用户发放相同金额
      await User.updateMany({status:'approved'},{$inc:{earnings:parseFloat(amount)}});
      res.json({success:true,message:'已给所有用户发放分红'});
    } else {
      await User.updateOne({openid:userId},{$inc:{earnings:parseFloat(amount)}});
      res.json({success:true});
    }
  } catch(e){ res.status(500).json({error:e.message}); }
});

// GET /api/admin/network - 获取分级代理网络（邀请关系链）
router.get('/network', adminAuth, async (req, res) => {
  try {
    const allUsers = await User.find()
      .select('openid nickname invitedBy status createdAt exchange uid earnings')
      .lean();
    
    // 构建用户映射
    const userMap = {};
    allUsers.forEach(u => {
      userMap[u.openid] = {
        ...u,
        platform: ExchangeService.getPublicExchangeId(u.exchange),
        invitees: [],
        allDownlines: []
      };
    });
    
    // 构建邀请关系树
    const roots = [];
    allUsers.forEach(u => {
      if (u.invitedBy && userMap[u.invitedBy]) {
        userMap[u.invitedBy].invitees.push(userMap[u.openid]);
      } else {
        roots.push(userMap[u.openid]);
      }
    });
    
    function collectAllDownlines(user) {
      const all = [];
      user.invitees.forEach(invitee => {
        all.push(invitee);
        const subDownlines = collectAllDownlines(invitee);
        all.push(...subDownlines);
      });
      return all;
    }
    
    function countDownlines(user) {
      let count = user.invitees.length;
      user.invitees.forEach(invitee => {
        count += countDownlines(invitee);
      });
      return count;
    }
    
    const networkData = allUsers.map(u => {
      const totalDownlines = countDownlines(userMap[u.openid]);
      const allDownlines = collectAllDownlines(userMap[u.openid]);
      return {
        ...u,
        platform: ExchangeService.getPublicExchangeId(u.exchange),
        totalDownlines,
        allDownlines
      };
    });
    
    networkData.sort((a, b) => b.totalDownlines - a.totalDownlines);
    
    res.json({
      success: true,
      totalUsers: allUsers.length,
      rootUsers: roots.length,
      network: networkData
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/admin/clear-network - 清除用户代理关系
router.post('/clear-network', adminAuth, async (req, res) => {
  try {
    const { userId } = req.body;
    if (!userId) {
      return res.status(400).json({ success: false, message: '缺少用户ID' });
    }

    // 清除该用户的邀请人
    await User.updateOne(
      { openid: userId },
      { $unset: { invitedBy: 1 } }
    );

    // 清除所有以该用户为邀请人的下级的邀请关系
    await User.updateMany(
      { invitedBy: userId },
      { $unset: { invitedBy: 1 } }
    );

    res.json({ success: true, message: '代理关系已清除' });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/admin/update-earnings - 修改用户收益
router.post('/update-earnings', adminAuth, async (req, res) => {
  try {
    const { userId, newAmount } = req.body;
    if (!userId || newAmount === undefined) {
      return res.status(400).json({ success: false, message: '缺少参数' });
    }

    await User.updateOne(
      { openid: userId },
      { $set: { earnings: parseFloat(newAmount) } }
    );

    res.json({ success: true, message: '收益已更新' });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/admin/update-assets - 修改用户总资产
router.post('/update-assets', adminAuth, async (req, res) => {
  try {
    const { userId, newAssets } = req.body;
    if (!userId || newAssets === undefined) {
      return res.status(400).json({ success: false, message: '缺少参数' });
    }

    const { RankingRecord } = require('../models/index');
    
    // 更新 RankingRecord 中的总资产
    await RankingRecord.findOneAndUpdate(
      { userId },
      { $set: { totalAssets: parseFloat(newAssets) } },
      { upsert: true }
    );

    res.json({ success: true, message: '总资产已更新' });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/admin/delete-user - 删除用户
router.post('/delete-user', adminAuth, async (req, res) => {
  try {
    const { userId } = req.body;
    if (!userId) {
      return res.status(400).json({ success: false, message: '缺少用户ID' });
    }

    const AssetSnapshot = require('../models/AssetSnapshot');
    const EarningsRecord = require('../models/EarningsRecord');
    
    // 删除用户相关数据
    await Promise.all([
      User.deleteOne({ openid: userId }),
      RankingRecord.deleteOne({ userId }),
      AssetSnapshot.deleteMany({ userId }),
      EarningsRecord.deleteMany({ userId })
    ]);

    res.json({ success: true, message: '用户已删除' });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/admin/toggle-referral - 切换用户推荐有效性
router.post('/toggle-referral', adminAuth, async (req, res) => {
  try {
    const { userId, valid } = req.body;
    if (!userId) {
      return res.status(400).json({ success: false, message: '缺少用户ID' });
    }

    await User.updateOne(
      { openid: userId },
      { $set: { referralValid: valid } }
    );

    res.json({ success: true, message: valid ? '已设为有效' : '已设为无效' });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/promo-users', adminAuth, async (req, res) => {
  try {
    const usersWithPromoCode = await User.find({ promoCode: { $exists: true, $nin: ['', null] } }).lean();
    const promoUsers = [];
    for (const u of usersWithPromoCode) {
      const referredUsers = await User.find({ invitedBy: u.openid }).lean();
      promoUsers.push({
        openid: u.openid,
        nickname: u.nickname,
        exchange: u.exchange,
        uid: u.uid,
        promoCode: u.promoCode,
        earnings: u.earnings || 0,
        referredUsers: referredUsers.map(ru => ({
          openid: ru.openid,
          nickname: ru.nickname,
          exchange: ru.exchange,
          uid: ru.uid,
          earnings: ru.earnings || 0,
          invitedByPromoCode: ru.invitedByPromoCode || ''
        }))
      });
    }
    const promoCodeReferred = await User.find({ invitedByPromoCode: { $ne: '' }, invitedBy: '' }).lean();
    for (const ru of promoCodeReferred) {
      const referrer = await User.findOne({ promoCode: ru.invitedByPromoCode }).lean();
      if (referrer && !usersWithPromoCode.find(u => u.openid === referrer.openid)) {
        const otherReferred = await User.find({ invitedBy: referrer.openid }).lean();
        promoUsers.push({
          openid: referrer.openid,
          nickname: referrer.nickname,
          exchange: referrer.exchange,
          uid: referrer.uid,
          promoCode: referrer.promoCode,
          earnings: referrer.earnings || 0,
          referredUsers: otherReferred.map(r => ({
            openid: r.openid,
            nickname: r.nickname,
            exchange: r.exchange,
            uid: r.uid,
            earnings: r.earnings || 0,
            invitedByPromoCode: r.invitedByPromoCode || ''
          }))
        });
      }
    }
    res.json({ promoUsers });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
