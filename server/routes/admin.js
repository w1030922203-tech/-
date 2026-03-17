// routes/admin.js
const express = require('express');
const router  = express.Router();
const User    = require('../models/User');
const { RankingRecord } = require('../models/index');

function adminAuth(req, res, next) {
  const token = req.headers['x-admin-token'];
  if (!token || token !== process.env.ADMIN_TOKEN) {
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
    
    // 搜索功能：支持昵称、UID、交易所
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
        exchange:   u.exchange,
        status:     u.status,
        rejectReason: u.rejectReason,
        isAdmin:    u.isAdmin,
        invitedBy:  u.invitedBy,
        inviterNickname: userMap[u.invitedBy] ? userMap[u.invitedBy].nickname : '',
        earnings:   u.earnings || 0,
        totalAssets: rMap[u.openid]?.totalAssets || 0,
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
      userId, nickname: user.nickname, type, amount: parseFloat(amount),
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

module.exports = router;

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

// ===== 提现审核 =====
const {Withdrawal}=require('./partner');
router.get('/withdrawals', adminAuth, async(req,res)=>{
  try {
    const {status='pending'}=req.query;
    const wds=await Withdrawal.find({status}).sort({createdAt:-1}).lean();
    const users=await User.find({openid:{$in:wds.map(w=>w.userId)}}).lean();
    const uMap={}; users.forEach(u=>uMap[u.openid]=u);
    res.json(wds.map(w=>({...w, nickname:uMap[w.userId]?.nickname||'未知用户', exchange:uMap[w.userId]?.exchange||'', uid:uMap[w.userId]?.uid||''})));
  } catch(e){ res.status(500).json({error:e.message}); }
});
router.post('/withdrawal-review', adminAuth, async(req,res)=>{
  try {
    const {id,action,rejectReason}=req.body;
    const wd=await Withdrawal.findById(id);
    if(!wd) return res.status(404).json({error:'不存在'});
    if(action==='approve'){
      await Withdrawal.findByIdAndUpdate(id,{status:'approved',processedAt:new Date()});
      // 扣除用户余额
      await User.updateOne({openid:wd.userId},{$inc:{earnings:-wd.amount}});
    } else {
      await Withdrawal.findByIdAndUpdate(id,{status:'rejected',rejectReason:rejectReason||'',processedAt:new Date()});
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
    const allUsers = await User.find().select('openid nickname invitedBy status createdAt').lean();
    
    // 构建用户映射
    const userMap = {};
    allUsers.forEach(u => {
      userMap[u.openid] = {
        ...u,
        invitees: [] // 下级列表
      };
    });
    
    // 构建邀请关系树
    const roots = []; // 顶级用户（没有邀请人）
    allUsers.forEach(u => {
      if (u.invitedBy && userMap[u.invitedBy]) {
        // 有邀请人，添加到邀请人的下级列表
        userMap[u.invitedBy].invitees.push(userMap[u.openid]);
      } else {
        // 没有邀请人，是顶级用户
        roots.push(userMap[u.openid]);
      }
    });
    
    // 递归计算每个用户的下级总数（包括间接下级）
    function countDownlines(user) {
      let count = user.invitees.length;
      user.invitees.forEach(invitee => {
        count += countDownlines(invitee);
      });
      return count;
    }
    
    // 递归构建关系链文本
    function buildChain(user, depth = 0) {
      let text = '  '.repeat(depth) + `└─ ${user.nickname} (${user.status})\n`;
      user.invitees.forEach(invitee => {
        text += buildChain(invitee, depth + 1);
      });
      return text;
    }
    
    // 计算每个用户的团队数据
    const networkData = roots.map(root => {
      const totalDownlines = countDownlines(root);
      return {
        ...root,
        totalDownlines,
        chain: buildChain(root)
      };
    });
    
    // 按团队大小排序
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
