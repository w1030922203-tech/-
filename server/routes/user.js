// routes/user.js
const express = require('express');
const router  = express.Router();
const User    = require('../models/User');
const { RankingRecord } = require('../models/index');
const auth    = require('../middleware/auth');

// GET /api/user/stats - 供 profile.js 使用，直接返回扁平数据（无嵌套 success/data）
router.get('/stats', auth, async (req, res) => {
  try {
    const user    = await User.findOne({ openid: req.userId });
    if (!user) return res.status(404).json({ error: '用户不存在' });

    // 先尝试获取实时数据，确保数据最新
    try {
      const { RankingRecord, ApiConfig } = require('../models/index');
      const CryptoUtil = require('../utils/crypto');
      const ExchangeService = require('../services/exchangeService');
      const SnapshotService = require('../services/snapshotService');
      const _calcRates = require('./assets')._calcRates;

      const configs = await ApiConfig.find({ userId: req.userId, isValid: true });
      if (configs.length) {
        // 有 API 配置，获取实时数据
        let totalAssets = 0;
        let totalNetDeposit = 0;

        const firstSnap = await require('../models/AssetSnapshot').findOne({ userId: req.userId }).sort({ date: 1 }).lean();
        const since = firstSnap ? new Date(firstSnap.date).getTime() : 0;

        for (const config of configs) {
          try {
            const apiKey = CryptoUtil.decrypt(config.apiKey);
            const secretKey = CryptoUtil.decrypt(config.secretKey);
            const passphrase = config.passphrase ? CryptoUtil.decrypt(config.passphrase) : '';

            const balances = await ExchangeService.getBalances(config.exchange, apiKey, secretKey, passphrase);
            for (const b of balances) {
              if (b.valueUSDT > 0.01) {
                if (b.account !== 'futures' || b.side === 'BALANCE' || b.side === 'NONE') {
                  totalAssets += b.valueUSDT;
                }
              }
            }

            const netDeposit = await ExchangeService.getNetDeposit(config.exchange, apiKey, secretKey, passphrase, since);
            totalNetDeposit += netDeposit;
          } catch (e) {
            console.error(`[UserStats] ${config.exchange} 失败:`, e.message);
          }
        }

        // 更新快照和排行榜
        await SnapshotService.takeUserHourlySnapshot(req.userId);
        const rates = await _calcRates(req.userId, totalAssets, totalNetDeposit);

        // 更新 RankingRecord
        const today = new Date().toISOString().split('T')[0];
        const d = new Date(today);
        const monthStart = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-01';
        const yearStart = d.getFullYear() + '-01-01';
        const AssetSnapshot = require('../models/AssetSnapshot');
        const [monthDays, yearDays, totalDays] = await Promise.all([
          AssetSnapshot.countDocuments({ userId: req.userId, date: { $gte: monthStart, $lte: today } }),
          AssetSnapshot.countDocuments({ userId: req.userId, date: { $gte: yearStart, $lte: today } }),
          AssetSnapshot.countDocuments({ userId: req.userId })
        ]);

        await RankingRecord.findOneAndUpdate(
          { userId: req.userId },
          { $set: {
            userId, totalAssets, monthRate: rates.monthRate, monthDays,
            yearRate: rates.yearRate, yearDays, totalRate: rates.cumRate, totalDays,
            nickname: user.nickname, avatar: user.avatar, exchange: user.exchange,
            updatedAt: new Date()
          }},
          { upsert: true }
        );
      }
    } catch (e) {
      console.error('[UserStats] 获取实时数据失败:', e.message);
      // 继续返回数据库数据
    }

    // 返回 RankingRecord 数据（可能刚被更新）
    const ranking = await RankingRecord.findOne({ userId: req.userId }).lean();

    res.json({
      nickname:    user.nickname,
      uid:         user.uid,
      exchange:    user.exchange,
      status:      user.status,
      earnings:    user.earnings       || 0,
      totalAssets: ranking?.totalAssets || 0,
      monthRate:   ranking?.monthRate   || 0,
      monthDays:   ranking?.monthDays   || 0,
      monthRank:   null,
      yearRate:    ranking?.yearRate    || 0,
      yearDays:    ranking?.yearDays    || 0,
      totalRate:   ranking?.totalRate   || 0,
      totalDays:   ranking?.totalDays   || 0
    });
  } catch (e) {
    console.error('[User] stats error:', e);
    res.status(500).json({ error: '服务器错误' });
  }
});

// GET /api/user/profile - 刷新用户信息（供 profile.js onShow 调用）
router.get('/profile', auth, async (req, res) => {
  try {
    const user = await User.findOne({ openid: req.userId });
    if (!user) return res.status(404).json({ success: false, message: '用户不存在' });
    res.json({
      success: true,
      user: {
        openid:       user.openid,
        nickname:     user.nickname,
        uid:          user.uid,
        exchange:     user.exchange,
        avatar:       user.avatar,
        status:       user.status,
        rejectReason: user.rejectReason,
        isAdmin:      user.isAdmin,
        earnings:     user.earnings,
        createdAt:    user.createdAt
      }
    });
  } catch (e) {
    res.status(500).json({ success: false, message: '服务器错误' });
  }
});

module.exports = router;

// POST /api/user/update-profile
router.post('/update-profile', auth, async (req, res) => {
  try {
    const { nickname, signature, avatar, privacyLevel } = req.body;
    if (!nickname?.trim()) return res.json({success:false, message:'昵称不能为空'});
    const user = await User.findOneAndUpdate(
      { openid:req.userId },
      { $set:{ nickname:nickname.trim(), signature:signature||'', avatar:avatar||'', privacyLevel:privacyLevel||'public' } },
      { new:true }
    );
    res.json({success:true, user});
  } catch(e) { res.status(500).json({error:e.message}); }
});

// GET /api/user/public/:userId  —— 公开信息（排行榜点击）
router.get('/public/:userId', async (req, res) => {
  try {
    const user = await User.findOne({ openid:req.params.userId }).lean();
    if (!user) return res.status(404).json({error:'用户不存在'});
    // 检查是否已关注
    const mongoose = require('mongoose');
    let isFollowing = false;
    const token = (req.headers.authorization||'').replace('Bearer ','');
    if (token) {
      try {
        const jwt = require('jsonwebtoken');
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        const Follow = mongoose.models.Follow;
        if (Follow) isFollowing = !!(await Follow.findOne({followerId:decoded.openid, followingId:req.params.userId}));
      } catch(e){}
    }
    res.json({
      user: {
        openid:user.openid, nickname:user.nickname, avatar:user.avatar,
        signature:user.signature||'', exchange:user.exchange, status:user.status,
        privacyLevel:user.privacyLevel||'public'
      },
      isFollowing
    });
  } catch(e) { res.status(500).json({error:e.message}); }
});

// POST /api/user/follow/:userId
router.post('/follow/:userId', auth, async (req, res) => {
  try {
    const mongoose = require('mongoose');
    const followSchema = new mongoose.Schema({followerId:String,followingId:String,createdAt:{type:Date,default:Date.now}},{versionKey:false});
    followSchema.index({followerId:1,followingId:1},{unique:true});
    const Follow = mongoose.models.Follow || mongoose.model('Follow', followSchema);
    const existing = await Follow.findOne({followerId:req.userId, followingId:req.params.userId});
    if (existing) {
      await Follow.deleteOne({_id:existing._id});
      res.json({isFollowing:false});
    } else {
      await Follow.create({followerId:req.userId, followingId:req.params.userId});
      res.json({isFollowing:true});
    }
  } catch(e) { res.status(500).json({error:e.message}); }
});

// POST /api/user/upload-avatar  (文件上传)
const path = require('path');
const fs   = require('fs');
router.post('/upload-avatar', auth, (req, res) => {
  // 使用 multipart，此处用简化方案：接收base64或用微信云存储
  res.json({success:true, avatarUrl:'/images/default-avatar.png', message:'请配置文件存储服务'});
});
