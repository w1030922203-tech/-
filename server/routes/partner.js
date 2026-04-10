const express = require('express');
const router  = express.Router();
const auth    = require('../middleware/auth');
const User    = require('../models/User');
const mongoose = require('mongoose');
const ExchangeService = require('../services/exchangeService');

const wdSchema = new mongoose.Schema({
  userId:String, amount:Number, address:String, network:String,
  remark:String, status:{ type:String, enum:['pending','approved','rejected'], default:'pending' },
  rejectReason:String, createdAt:{ type:Date, default:Date.now }, processedAt:Date
}, {versionKey:false});
const Exchange = mongoose.models.Exchange || mongoose.model('Exchange', wdSchema);

async function ensurePromoCode(user) {
  if (user.promoCode) return user.promoCode;
  const lastUser = await User.find({ promoCode: { $exists: true, $ne: '' } })
    .sort({ promoCode: -1 })
    .limit(1)
    .lean();
  let nextNum = 1001;
  if (lastUser.length > 0 && lastUser[0].promoCode) {
    const lastNum = parseInt(lastUser[0].promoCode, 10);
    if (!isNaN(lastNum) && lastNum >= 1001) {
      nextNum = lastNum + 1;
    }
  }
  const code = String(nextNum);
  user.promoCode = code;
  await user.save();
  return code;
}

// GET /api/partner/data
router.get('/data', auth, async (req, res) => {
  try {
    const user = await User.findOne({ openid:req.userId });
    const promoCode = await ensurePromoCode(user);
    const inviteList = await User.find({ invitedBy:req.userId }).sort({createdAt:-1}).lean();
    const exchanges = await Exchange.find({ userId:req.userId }).sort({createdAt:-1}).limit(10).lean();
    res.json({
      isPartner: inviteList.length > 0,
      inviteCount: inviteList.length,
      earnings: user.earnings || 0,
      promoCode,
      inviteList: inviteList.map(u=>({
        openid:u.openid, nickname:u.nickname, platform:ExchangeService.getPublicExchangeId(u.exchange),
        status:u.status, joinDate:u.createdAt?.toISOString().slice(0,10)
      })),
      exchangeHistory: exchanges.map(e=>({
        _id:e._id, amount:e.amount, network:e.network,
        status:e.status, createdAt:e.createdAt?.toISOString().slice(0,10)
      }))
    });
  } catch(e) { res.status(500).json({error:e.message}); }
});

// GET /api/partner/verify-promo/:code
router.get('/verify-promo/:code', async (req, res) => {
  try {
    const { code } = req.params;
    if (!code || code.length < 4) return res.json({ valid: false, message: '推广码无效' });
    const referrer = await User.findOne({ promoCode: code.trim() });
    if (!referrer) return res.json({ valid: false, message: '推广码不存在' });
    res.json({ valid: true, referrerNickname: referrer.nickname, referrerOpenid: referrer.openid });
  } catch(e) { res.status(500).json({error:e.message}); }
});

// POST /api/partner/exchange
router.post('/exchange', auth, async (req, res) => {
  try {
    const {amount} = req.body;
    const user = await User.findOne({ openid:req.userId });
    if (!user) return res.status(404).json({success:false,message:'用户不存在'});
    if ((user.earnings||0) < amount) return res.json({success:false,message:'余额不足'});
    if (amount < 10) return res.json({success:false,message:'最低兑换10U'});

    await Exchange.create({ 
      userId:req.userId, 
      amount, 
      address: '',
      network: user.exchange || '未知',
      remark: `用户申请兑换，平台：${user.exchange || '未知'}，UID：${user.uid || '未知'}`
    });
    
    res.json({success:true, message:'兑换申请已提交，管理员将根据您的平台信息审核打款'});
  } catch(e) { res.status(500).json({error:e.message}); }
});

module.exports = router;
module.exports.Exchange = Exchange;
