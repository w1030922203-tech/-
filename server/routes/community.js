const express  = require('express');
const router   = express.Router();
const auth     = require('../middleware/auth');
const mongoose = require('mongoose');
const User     = require('../models/User');

// 留言Model
const commentSchema = new mongoose.Schema({
  targetUserId:  String,  // 被留言的用户
  authorId:      String,  // 留言者openid
  authorNickname:String,
  authorAvatar:  String,
  content:       String,
  likes:         { type:Number, default:0 },
  likedBy:       [String],
  status:        { type:String, enum:['visible','hidden','pending'], default:'visible' },
  hasImage:      { type:Boolean, default:false },
  imageUrl:      String,
  createdAt:     { type:Date, default:Date.now }
}, {versionKey:false});
const Comment = mongoose.models.Comment || mongoose.model('Comment', commentSchema);

// 关注Model
const followSchema = new mongoose.Schema({
  followerId: String, followingId: String, createdAt:{ type:Date, default:Date.now }
}, {versionKey:false});
followSchema.index({followerId:1, followingId:1}, {unique:true});
const Follow = mongoose.models.Follow || mongoose.model('Follow', followSchema);

// 违禁词（从数据库读取）
const bannedWordSchema = new mongoose.Schema({ word:String, addedAt:{ type:Date, default:Date.now } }, {versionKey:false});
const BannedWord = mongoose.models.BannedWord || mongoose.model('BannedWord', bannedWordSchema);

async function checkBannedWords(content) {
  const words = await BannedWord.find().lean();
  for (const w of words) {
    if (content.includes(w.word)) return w.word;
  }
  return null;
}

// GET /api/community/comments/:userId
router.get('/comments/:userId', async (req, res) => {
  try {
    const comments = await Comment.find({ targetUserId:req.params.userId, status:'visible' })
      .sort({ createdAt:-1 }).limit(50).lean();
    res.json({ comments: comments.map(c=>({
      ...c, timeStr: formatTime(c.createdAt)
    }))});
  } catch(e) { res.status(500).json({error:e.message}); }
});

// POST /api/community/comment
router.post('/comment', auth, async (req, res) => {
  try {
    const { targetUserId, content, imageUrl } = req.body;
    if (!content?.trim()) return res.json({success:false, message:'内容不能为空'});
    if (content.length > 200) return res.json({success:false, message:'内容太长'});

    // 违禁词检查
    const hit = await checkBannedWords(content);
    if (hit) return res.json({success:false, message:`内容包含违禁词，请修改后重试`});

    const author = await User.findOne({ openid:req.userId });
    if (!author) return res.status(401).json({success:false, message:'未登录'});

    // 有图片的留言需要审核
    const needReview = !!imageUrl;
    const comment = await Comment.create({
      targetUserId, authorId:req.userId,
      authorNickname:author.nickname, authorAvatar:author.avatar,
      content:content.trim(),
      status: needReview ? 'pending' : 'visible',
      hasImage:needReview, imageUrl:imageUrl||''
    });

    res.json({ success:true, needReview, comment });
  } catch(e) { res.status(500).json({error:e.message}); }
});

// POST /api/community/like/:commentId
router.post('/like/:commentId', auth, async (req, res) => {
  try {
    const c = await Comment.findById(req.params.commentId);
    if (!c) return res.status(404).json({error:'留言不存在'});
    const idx = c.likedBy.indexOf(req.userId);
    if (idx > -1) {
      c.likedBy.splice(idx,1); c.likes = Math.max(0, c.likes-1);
    } else {
      c.likedBy.push(req.userId); c.likes++;
    }
    await c.save();
    res.json({ success:true, likes:c.likes });
  } catch(e) { res.status(500).json({error:e.message}); }
});

function formatTime(d) {
  if (!d) return '';
  const diff = Date.now()-new Date(d).getTime();
  if (diff<60000) return '刚刚';
  if (diff<3600000) return Math.floor(diff/60000)+'分钟前';
  if (diff<86400000) return Math.floor(diff/3600000)+'小时前';
  return new Date(d).toLocaleDateString('zh-CN',{month:'numeric',day:'numeric'});
}

module.exports = router;
module.exports.Comment = Comment;
module.exports.BannedWord = BannedWord;
