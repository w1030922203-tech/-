// services/activityService.js
const Activity = require('../models/Activity');
const Winner = require('../models/Winner');
const User = require('../models/User');
const EarningsRecord = require('../models/EarningsRecord');
const PresetWinner = require('../models/PresetWinner');

class ActivityService {
  /**
   * 自动开奖
   * @param {string} type - 'daily' 或 'weekly'
   * @param {number} defaultAmount - 默认奖金金额
   */
  async autoDraw(type, defaultAmount = 100) {
    const today = new Date().toISOString().slice(0, 10);
    const weekNum = this.getWeekNum();
    
    // 检查是否有预设中奖用户
    let query = { type };
    if (type === 'weekly') {
      query.week = weekNum;
    }
    
    const preset = await PresetWinner.findOne(query).lean();
    
    let winnerUserId, winnerNickname, amount;
    
    if (preset) {
      // 使用预设中奖用户
      amount = preset.amount || defaultAmount;
      
      if (preset.isVirtual) {
        // 虚拟用户中奖，自动生成昵称
        const luckyWords = ['幸运星', '锦鲤', '幸运儿', '好运王', '福星', '财神', '幸运星君', '天选之子'];
        const randomNum = Math.floor(Math.random() * 8888) + 1000;
        const word = luckyWords[Math.floor(Math.random() * luckyWords.length)];
        winnerNickname = `${word}${randomNum}`;
        winnerUserId = null;
        
        console.log(`[Activity] ${type} 虚拟用户中奖：${winnerNickname}, 金额：$${amount}`);
      } else {
        // 随机抽取真实用户
        const activities = await Activity.find({ type, date: type === 'daily' ? today : undefined, week: type === 'weekly' ? weekNum : undefined }).lean();
        const approvedUsers = await User.find({ status: 'approved' }).select('openid').lean();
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
        
        winnerNickname = user.nickname;
        
        // 添加收益到股东收益
        await EarningsRecord.create({
          userId: winnerUserId,
          type: 'activity',
          amount: amount,
          description: `${type === 'daily' ? '天天有奖' : '周周有奖'}中奖奖励`,
          createdAt: new Date()
        });
        
        console.log(`[Activity] ${type} 真实用户中奖：${winnerNickname}, 金额：$${amount}`);
      }
      
      // 删除预设记录（开奖后清除）
      await PresetWinner.deleteOne(query);
    } else {
      // 没有预设，随机抽取审核通过的用户
      
      // 获取所有参与者
      const activities = await Activity.find({ type, date: type === 'daily' ? today : undefined, week: type === 'weekly' ? weekNum : undefined }).lean();
      
      // 只获取审核通过的用户
      const approvedUsers = await User.find({ status: 'approved' }).select('openid').lean();
      const approvedUserIds = new Set(approvedUsers.map(u => u.openid));
      
      // 过滤出审核通过的参与者
      const approvedParticipants = activities.filter(p => approvedUserIds.has(p.userId));
      
      if (approvedParticipants.length === 0) {
        console.log(`[Activity] ${type} 今日暂无审核通过的参与者`);
        return { success: false, message: '暂无审核通过的参与者' };
      }
      
      // 随机抽取
      const randomIndex = Math.floor(Math.random() * approvedParticipants.length);
      winnerUserId = approvedParticipants[randomIndex].userId;
      
      // 获取用户信息
      const user = await User.findOne({ openid: winnerUserId });
      if (!user) {
        console.error(`[Activity] 用户不存在：${winnerUserId}`);
        return { success: false, message: '用户不存在' };
      }
      
      winnerNickname = user.nickname;
      amount = defaultAmount;
      
      // 添加收益到股东收益
      await EarningsRecord.create({
        userId: winnerUserId,
        type: 'activity',
        amount: amount,
        description: `${type === 'daily' ? '天天有奖' : '周周有奖'}自动开奖奖励`,
        createdAt: new Date()
      });
      
      console.log(`[Activity] ${type} 随机抽取真实用户中奖：${winnerNickname}, 金额：$${amount}`);
    }
    
    // 记录中奖信息
    await Winner.create({
      userId: winnerUserId,
      nickname: winnerNickname,
      type,
      amount: amount,
      date: today,
      week: type === 'weekly' ? weekNum : undefined
    });
    
    console.log(`[Activity] ${type} 开奖成功：${winnerNickname}, 金额：$${amount}`);
    return {
      success: true,
      winner: {
        userId: winnerUserId,
        nickname: winnerNickname,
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
