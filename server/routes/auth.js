// routes/auth.js
const express = require('express');
const router  = express.Router();
const axios   = require('axios');
const jwt     = require('jsonwebtoken');
const User    = require('../models/User');
const https   = require('https');

const wxAxios = axios.create({
  timeout: 10000,
  httpsAgent: new https.Agent({ rejectUnauthorized: false }),
  proxy: false
});

// POST /api/auth/register
router.post('/register', async (req, res) => {
  try {
    const { code, uid, nickname, platform, exchange, inviter, promoCode, testMode } = req.body;
    const exchangeValue = platform || exchange;
    
    console.log('[Auth] 收到注册请求:', { uid, nickname, exchange: exchangeValue, inviter, promoCode, testMode: !!testMode });

    if (!uid)      return res.json({ success: false, message: '请填写UID' });
    if (!nickname) return res.json({ success: false, message: '请填写昵称' });
    if (!exchangeValue) return res.json({ success: false, message: '请选择平台' });

    let openid;
    
    // 测试模式：使用本地生成的 openid（开发测试用）
    if (testMode) {
      openid = 'test_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6);
      console.log('[Auth] 测试模式注册，生成 openid:', openid);
    } else {
      // 真实微信登录模式
      if (!code) return res.json({ success: false, message: '缺少微信授权code' });
      
      console.log('[Auth] 微信登录参数:', {
        appid: process.env.WX_APPID,
        secret: process.env.WX_SECRET ? '已设置' : '未设置',
        code: code
      });
      
      const wxRes = await wxAxios.get('https://api.weixin.qq.com/sns/jscode2session', {
        params: {
          appid:      process.env.WX_APPID,
          secret:     process.env.WX_SECRET,
          js_code:    code,
          grant_type: 'authorization_code'
        },
        timeout: 8000
      });

      console.log('[Auth] 微信返回:', wxRes.data);

      if (wxRes.data.errcode) {
        return res.json({ success: false, message: `微信认证失败: ${wxRes.data.errmsg}` });
      }
      
      openid = wxRes.data.openid;
    }

    // 已注册用户：检查状态
    let user = await User.findOne({ openid });
    if (user) {
      // 审核未通过的用户可以重新注册
      if (user.status === 'rejected') {
        console.log('[Auth] 用户审核未通过，允许重新注册:', openid);
        user.uid = uid.trim();
        user.nickname = nickname.trim();
        user.exchange = exchangeValue;
        user.status = 'approved';
        user.approvedAt = new Date();
        user.rejectReason = '';
        if (inviter) user.invitedBy = inviter;
        await user.save();
        console.log('[Auth] 用户信息已更新，已自动审核通过:', user._id);
      } else {
        console.log('[Auth] 用户已存在，直接登录:', openid);
      }
      const token = jwt.sign({ openid }, process.env.JWT_SECRET, { expiresIn: '30d' });
      return res.json({ success: true, token, user });
    }

    // 新注册 - 自动审核通过
    console.log('[Auth] 创建新用户:', { openid, uid, nickname, exchange: exchangeValue });
    
    let inviterOpenid = inviter || '';
    if (promoCode && !inviterOpenid) {
      const referrer = await User.findOne({ promoCode: promoCode.trim() });
      if (referrer) {
        inviterOpenid = referrer.openid;
        console.log('[Auth] 推广码匹配成功，上级用户:', referrer.nickname);
      } else {
        console.log('[Auth] 推广码无效:', promoCode);
      }
    }
    
    user = await User.create({
      openid, uid: uid.trim(), nickname: nickname.trim(),
      exchange: exchangeValue, invitedBy: inviterOpenid,
      invitedByPromoCode: promoCode ? promoCode.trim() : '',
      status: 'approved',
      approvedAt: new Date()
    });
    console.log('[Auth] 新用户创建成功，已自动审核通过:', user._id, 'openid:', openid);

    if (promoCode) {
      try {
        const Activity = require('../models/Activity');
        const dayjs = require('dayjs');
        const utc = require('dayjs/plugin/utc');
        const timezone = require('dayjs/plugin/timezone');
        dayjs.extend(utc);
        dayjs.extend(timezone);
        const today = dayjs().tz('Asia/Shanghai').format('YYYY-MM-DD');
        await Activity.findOneAndUpdate(
          { userId: openid, type: 'daily', date: today },
          { userId: openid, type: 'daily', date: today },
          { upsert: true }
        );
        console.log('[Auth] 推广码注册用户已自动参与今日天天有奖:', openid);
      } catch (actErr) {
        console.error('[Auth] 自动参与天天有奖失败:', actErr.message);
      }
    }

    const token = jwt.sign({ openid }, process.env.JWT_SECRET, { expiresIn: '30d' });
    res.json({ success: true, token, user, needApproval: true });

  } catch (e) {
    console.error('[Auth] register error:', e.message);
    res.status(500).json({ success: false, message: '服务器内部错误，请稍后重试' });
  }
});

// GET /api/auth/status —— 刷新用户状态（供前端轮询用）
router.get('/status', require('../middleware/auth'), async (req, res) => {
  try {
    const user = await User.findOne({ openid: req.userId });
    if (!user) return res.status(404).json({ error: '用户不存在' });
    res.json({ user });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
