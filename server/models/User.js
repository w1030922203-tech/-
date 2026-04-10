const mongoose = require('mongoose');
const userSchema = new mongoose.Schema({
  openid:       { type:String, required:true, unique:true },
  nickname:     { type:String, required:true },
  uid:          { type:String, required:true },
  exchange:     { type:String, required:true },
  avatar:       { type:String, default:'' },
  signature:    { type:String, default:'' },
  privacyLevel: { type:String, enum:['public','friends','private'], default:'public' },
  status:       { type:String, enum:['pending','approved','rejected'], default:'approved' },
  rejectReason: { type:String, default:'' },
  isAdmin:      { type:Boolean, default:false },
  invitedBy:    { type:String, default:'' },
  invitedByPromoCode: { type:String, default:'' },
  promoCode:    { type:String, default:'' },
  referralValid:{ type:Boolean, default:true },
  earnings:     { type:Number, default:0 },
  createdAt:    { type:Date, default:Date.now },
  approvedAt:   { type:Date }
}, {versionKey:false});
module.exports = mongoose.model('User', userSchema);
