const mongoose = require('mongoose');
const userSchema = new mongoose.Schema({
  openid:       { type:String, required:true, unique:true },
  nickname:     { type:String, required:true },
  uid:          { type:String, required:true },
  exchange:     { type:String, required:true },
  avatar:       { type:String, default:'' },
  signature:    { type:String, default:'' },         // 个人签名
  privacyLevel: { type:String, enum:['public','friends','private'], default:'public' }, // 隐私设置
  status:       { type:String, enum:['pending','approved','rejected'], default:'pending' },
  rejectReason: { type:String, default:'' },
  isAdmin:      { type:Boolean, default:false },
  invitedBy:    { type:String, default:'' },
  earnings:     { type:Number, default:0 },           // 股东收益余额
  createdAt:    { type:Date, default:Date.now },
  approvedAt:   { type:Date }
}, {versionKey:false});
module.exports = mongoose.model('User', userSchema);
