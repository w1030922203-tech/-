/**
 * 清理排行榜数据
 * 删除没有绑定 API 或没有实际天数的用户的排行榜记录
 */

require('dotenv').config();
const mongoose = require('mongoose');

async function cleanRankingData() {
  try {
    // 连接数据库
    await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/crypto-contest');
    console.log('✓ 数据库连接成功');

    const { RankingRecord, ApiConfig } = require('../models/index');
    const User = require('../models/User');
    const AssetSnapshot = require('../models/AssetSnapshot');

    // 获取所有已审核通过的用户
    const approvedUsers = await User.find({ status: 'approved' }).select('openid').lean();
    const approvedUserIds = approvedUsers.map(u => u.openid);
    console.log(`✓ 已审核用户数：${approvedUsers.length}`);

    // 获取所有绑定了有效 API 的用户
    const usersWithApi = await ApiConfig.find({ isValid: true }).distinct('userId');
    console.log(`✓ 绑定了有效 API 的用户数：${usersWithApi.length}`);

    // 获取所有有快照记录的用户
    const usersWithSnapshots = await AssetSnapshot.distinct('userId');
    console.log(`✓ 有快照记录的用户数：${usersWithSnapshots.length}`);

    // 获取所有排行榜记录
    const allRecords = await RankingRecord.find({ userId: { $in: approvedUserIds } }).lean();
    console.log(`✓ 当前排行榜记录数：${allRecords.length}`);

    // 找出需要删除的记录（没有绑定 API 或没有天数的用户）
    const toDelete = [];
    const toKeep = [];

    for (const record of allRecords) {
      const hasApi = usersWithApi.includes(record.userId);
      const hasSnapshot = usersWithSnapshots.includes(record.userId);
      const hasDays = (record.monthDays || 0) > 0 || (record.yearDays || 0) > 0 || (record.totalDays || 0) > 0;

      if (!hasApi || !hasSnapshot || !hasDays) {
        toDelete.push(record.userId);
        console.log(`✗ 删除：${record.nickname} (${record.userId}) - API:${hasApi}, 快照:${hasSnapshot}, 天数:${hasDays}`);
      } else {
        toKeep.push(record.userId);
        console.log(`✓ 保留：${record.nickname} (${record.userId}) - API:${hasApi}, 快照:${hasSnapshot}, 天数:${hasDays}`);
      }
    }

    // 删除不符合条件的记录
    if (toDelete.length > 0) {
      const result = await RankingRecord.deleteMany({ userId: { $in: toDelete } });
      console.log(`\n✓ 已删除 ${result.deletedCount} 条排行榜记录`);
    } else {
      console.log('\n✓ 没有需要删除的记录');
    }

    // 显示保留的记录
    console.log(`\n✓ 保留 ${toKeep.length} 条记录`);

    // 显示清理后的统计
    const remaining = await RankingRecord.find({}).lean();
    console.log(`\n清理后排行榜记录总数：${remaining.length}`);

    // 显示各榜单的前几名
    console.log('\n=== 月榜 Top 5 ===');
    const monthTop = remaining
      .filter(r => (r.monthDays || 0) > 0)
      .sort((a, b) => (b.monthRate || 0) - (a.monthRate || 0))
      .slice(0, 5);
    monthTop.forEach((r, i) => {
      console.log(`${i + 1}. ${r.nickname} - ${r.monthRate}% (${r.monthDays}天)`);
    });

    console.log('\n=== 年榜 Top 5 ===');
    const yearTop = remaining
      .filter(r => (r.yearDays || 0) > 0)
      .sort((a, b) => (b.yearRate || 0) - (a.yearRate || 0))
      .slice(0, 5);
    yearTop.forEach((r, i) => {
      console.log(`${i + 1}. ${r.nickname} - ${r.yearRate}% (${r.yearDays}天)`);
    });

    console.log('\n✓ 清理完成');
    process.exit(0);
  } catch (error) {
    console.error('✗ 错误:', error.message);
    console.error(error.stack);
    process.exit(1);
  }
}

cleanRankingData();
