const express = require('express');
const router  = express.Router();
const auth    = require('../middleware/auth');
const User    = require('../models/User');
const mongoose = require('mongoose');

const wdSchema = new mongoose.Schema({
  userId:String, amount:Number, address:String, network:String,
  remark:String, status:{ type:String, enum:['pending','approved','rejected'], default:'pending' },
  rejectReason:String, createdAt:{ type:Date, default:Date.now }, processedAt:Date
}, {versionKey:false});
const Withdrawal = mongoose.models.Withdrawal || mongoose.model('Withdrawal', wdSchema);

// GET /api/partner/data
router.get('/data', auth, async (req, res) => {
  try {
    const user = await User.findOne({ openid:req.userId });
    const inviteList = await User.find({ invitedBy:req.userId }).sort({createdAt:-1}).lean();
    const wds = await Withdrawal.find({ userId:req.userId }).sort({createdAt:-1}).limit(10).lean();
    res.json({
      isPartner: inviteList.length > 0,
      inviteCount: inviteList.length,
      earnings: user.earnings || 0,
      inviteList: inviteList.map(u=>({
        openid:u.openid, nickname:u.nickname, exchange:u.exchange,
        status:u.status, joinDate:u.createdAt?.toISOString().slice(0,10)
      })),
      withdrawHistory: wds.map(w=>({
        _id:w._id, amount:w.amount, network:w.network,
        status:w.status, createdAt:w.createdAt?.toISOString().slice(0,10)
      }))
    });
  } catch(e) { res.status(500).json({error:e.message}); }
});

// POST /api/partner/withdraw
router.post('/withdraw', auth, async (req, res) => {
  try {
    const {amount} = req.body;
    const user = await User.findOne({ openid:req.userId });
    if (!user) return res.status(404).json({success:false,message:'用户不存在'});
    if ((user.earnings||0) < amount) return res.json({success:false,message:'余额不足'});
    if (amount < 10) return res.json({success:false,message:'最低提现10U'});

    // 简化提现申请，不需要填写地址，后台根据用户交易所信息处理
    await Withdrawal.create({ 
      userId:req.userId, 
      amount, 
      address: '',  // 用户无需填写，后台根据交易所信息处理
      network: user.exchange || '未知',  // 使用交易所作为网络标识
      remark: `用户申请提现，交易所：${user.exchange || '未知'}，UID：${user.uid || '未知'}`
    });
    
    res.json({success:true, message:'提现申请已提交，管理员将根据您的交易所信息审核打款'});
  } catch(e) { res.status(500).json({error:e.message}); }
});

module.exports = router;
module.exports.Withdrawal = Withdrawal;
