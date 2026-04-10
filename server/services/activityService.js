// services/activityService.js
const Activity = require('../models/Activity');
const Winner = require('../models/Winner');
const User = require('../models/User');
const EarningsRecord = require('../models/EarningsRecord');
const PresetWinner = require('../models/PresetWinner');

class ActivityService {
  generateVirtualUid() {
    const exchanges = [
      { prefix: ['119', '120'], len: 9 },
      { prefix: ['102', '103', '104', '105'], len: 17 },
      { prefix: ['506', '507'], len: 8 },
      { prefix: ['497'], len: 9 },
    ];
    const ex = exchanges[Math.floor(Math.random() * exchanges.length)];
    const prefix = ex.prefix[Math.floor(Math.random() * ex.prefix.length)];
    const suffixLen = ex.len - prefix.length;
    let suffix = '';
    for (let i = 0; i < suffixLen; i++) {
      suffix += Math.floor(Math.random() * 10);
    }
    return prefix + suffix;
  }

  async autoDraw(type, defaultAmount = 100) {
    const today = new Date().toISOString().slice(0, 10);
    const weekNum = this.getWeekNum();
    
    // 检查是否有预设中奖用户
    let query = { type };
    if (type === 'weekly') {
      query.week = weekNum;
    }
    
    const preset = await PresetWinner.findOne(query).lean();
    
    let winnerUserId, winnerUid, winnerNickname, amount;
    
    if (preset) {
      amount = preset.amount || defaultAmount;
      
      if (preset.isVirtual) {
        winnerUid = preset.winnerUid || this.generateVirtualUid();
        winnerUserId = null;
        winnerNickname = '幸运星' + Math.floor(Math.random() * 9000 + 1000);
        
        console.log(`[Activity] ${type} 虚拟用户中奖：${winnerUid}, 金额：$${amount}`);
        
        await Winner.create({
          userId: winnerUserId,
          uid: winnerUid,
          nickname: winnerNickname,
          type,
          amount: amount,
          date: today,
          week: type === 'weekly' ? weekNum : undefined
        });
        
        await PresetWinner.deleteOne(query);
        
        console.log(`[Activity] ${type} 开奖成功：${winnerUid}, 金额：$${amount}`);
        return {
          success: true,
          winner: {
            userId: winnerUserId,
            uid: winnerUid,
            nickname: winnerNickname,
            amount: amount
          }
        };
      } else {
        // 随机抽取真实用户
        const activities = await Activity.find({ type, date: type === 'daily' ? today : undefined, week: type === 'weekly' ? weekNum : undefined }).lean();
        const approvedUsers = await User.find({ status: 'approved' }).select('openid uid').lean();
        const approvedUserIds = new Set(approvedUsers.map(u => u.openid));
        const approvedParticipants = activities.filter(p => approvedUserIds.has(p.userId));
        
        if (approvedParticipants.length === 0) {
          console.log(`[Activity] ${type} 预设随机抽取但无审核通过的参与者`);
          return { success: false, message: '无审核通过的参与者' };
        }
        
        const randomIndex = Math.floor(Math.random() * approvedParticipants.length);
        winnerUserId = approvedParticipants[randomIndex].userId;
        
        const user = await User.findOne({ openid: winnerUserId });
        if (!user) {
          console.error(`[Activity] 用户不存在：${winnerUserId}`);
          return { success: false, message: '用户不存在' };
        }
        
        winnerUid = user.uid;
        winnerNickname = user.nickname;
        
        await EarningsRecord.create({
          userId: winnerUserId,
          type: type === 'daily' ? 'daily_prize' : 'weekly_prize',
          amount: amount,
          description: `${type === 'daily' ? '天天有奖' : '周周有奖'}中奖奖励`,
          createdAt: new Date()
        });
        
        await User.updateOne(
          { openid: winnerUserId },
          { $inc: { earnings: amount } }
        );
        
        console.log(`[Activity] ${type} 真实用户中奖：${winnerUid}, 金额：$${amount}，已添加到奖励余额`);
      }
      
      await PresetWinner.deleteOne(query);
    } else {
      const activities = await Activity.find({ type, date: type === 'daily' ? today : undefined, week: type === 'weekly' ? weekNum : undefined }).lean();
      
      const approvedUsers = await User.find({ status: 'approved' }).select('openid uid').lean();
      const approvedUserIds = new Set(approvedUsers.map(u => u.openid));
      
      const approvedParticipants = activities.filter(p => approvedUserIds.has(p.userId));
      
      if (approvedParticipants.length === 0) {
        console.log(`[Activity] ${type} 今日暂无审核通过的参与者，自动生成虚拟用户中奖`);
        winnerUserId = null;
        winnerUid = this.generateVirtualUid();
        winnerNickname = '幸运星' + Math.floor(Math.random() * 9000 + 1000);
        amount = defaultAmount;
        
        console.log(`[Activity] ${type} 虚拟用户中奖：${winnerUid}, 金额：$${amount}`);
      } else {
        const randomIndex = Math.floor(Math.random() * approvedParticipants.length);
        winnerUserId = approvedParticipants[randomIndex].userId;
        
        const user = await User.findOne({ openid: winnerUserId });
        if (!user) {
          console.error(`[Activity] 用户不存在：${winnerUserId}`);
          return { success: false, message: '用户不存在' };
        }
        
        winnerUid = user.uid;
        winnerNickname = user.nickname;
        amount = defaultAmount;
        
        await EarningsRecord.create({
          userId: winnerUserId,
          type: type === 'daily' ? 'daily_prize' : 'weekly_prize',
          amount: amount,
          description: `${type === 'daily' ? '天天有奖' : '周周有奖'}自动开奖奖励`,
          createdAt: new Date()
        });
        
        await User.updateOne(
          { openid: winnerUserId },
          { $inc: { earnings: amount } }
        );
        
        console.log(`[Activity] ${type} 随机抽取真实用户中奖：${winnerUid}, 金额：$${amount}，已添加到奖励余额`);
      }
    }
    
    console.log(`[Activity] ${type} 创建 Winner 记录: userId=${winnerUserId}, uid=${winnerUid}, nickname=${winnerNickname}, amount=${amount}`);
    
    await Winner.create({
      userId: winnerUserId,
      uid: winnerUid,
      nickname: winnerNickname,
      type,
      amount: amount,
      date: today,
      week: type === 'weekly' ? weekNum : undefined
    });
    
    console.log(`[Activity] ${type} 开奖成功：${winnerUid}, 金额：$${amount}`);
    return {
      success: true,
      winner: {
        userId: winnerUserId,
        uid: winnerUid,
        amount: amount
      }
    };
  }
  
  /**
   * 获取当前周数
   */
  getWeekNum() {
    const now = new Date();
    const yearStart = new Date(now.getFullYear(), 0, 1);
    const days = Math.floor((now - yearStart) / (24 * 60 * 60 * 1000));
    const weekNum = Math.ceil((days + yearStart.getDay() + 1) / 7);
    return `${now.getFullYear()}-${weekNum.toString().padStart(2, '0')}`;
  }
}

module.exports = new ActivityService();
