// routes/auth.js
const express = require('express');
const router  = express.Router();
const axios   = require('axios');
const jwt     = require('jsonwebtoken');
const User    = require('../models/User');

// POST /api/auth/register
router.post('/register', async (req, res) => {
  try {
    const { code, uid, nickname, exchange, inviter, testMode } = req.body;
    
    console.log('[Auth] 收到注册请求:', { uid, nickname, exchange, inviter, testMode: !!testMode });

    if (!uid)      return res.json({ success: false, message: '请填写UID' });
    if (!nickname) return res.json({ success: false, message: '请填写昵称' });
    if (!exchange) return res.json({ success: false, message: '请选择交易所' });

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
      
      const wxRes = await axios.get('https://api.weixin.qq.com/sns/jscode2session', {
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

    // 已注册用户：直接返回当前状态（用于重新登录）
    let user = await User.findOne({ openid });
    if (user) {
      console.log('[Auth] 用户已存在，直接登录:', openid);
      const token = jwt.sign({ openid }, process.env.JWT_SECRET, { expiresIn: '30d' });
      return res.json({ success: true, token, user });
    }

    // 新注册
    console.log('[Auth] 创建新用户:', { openid, uid, nickname, exchange });
    user = await User.create({
      openid, uid: uid.trim(), nickname: nickname.trim(),
      exchange, invitedBy: inviter || '',
      status: 'pending'
    });
    console.log('[Auth] 新用户创建成功:', user._id, 'openid:', openid);

    const token = jwt.sign({ openid }, process.env.JWT_SECRET, { expiresIn: '30d' });
    res.json({ success: true, token, user });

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
