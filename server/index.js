require('dotenv').config({ path: __dirname + '/.env' });
const express  = require('express');
const mongoose = require('mongoose');
const cors     = require('cors');
const cron     = require('node-cron');

const app = express();
app.use(cors());
app.use(express.json());
const path = require('path');
app.use(express.static(path.join(__dirname, 'public')));

// 请求日志中间件
app.use((req, res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.url}`);
  next();
});

app.use('/api/auth',       require('./routes/auth'));
app.use('/api/user',       require('./routes/user'));
app.use('/api/admin',      require('./routes/admin'));
app.use('/api/assets',     require('./routes/assets'));
app.use('/api/ranking',    require('./routes/ranking'));
app.use('/api/api-config', require('./routes/apiConfig'));
app.use('/api/activity',   require('./routes/activity'));
app.use('/api/partner',    require('./routes/partner'));
app.use('/api/community',  require('./routes/community'));
app.use('/tg/api',        require('./routes/telegram'));
app.use('/api/quant',     require('./routes/quant'));

app.use('/tg', express.static(path.join(__dirname, 'public/web')));

app.get('/health', (req,res)=>res.json({ok:true,time:new Date().toISOString()}));

// 公开接口：获取推荐链接
app.get('/api/ref-links', async (req, res) => {
  try {
    const RefLink = require('./models/RefLink');
    const links = await RefLink.find().lean();
    const map = {};
    links.forEach(l => { map[l.exchange] = l; });
    res.json(map);
  } catch(e){ 
    console.error('[ref-links] error:', e);
    res.json({});
  }
});

mongoose.connect(process.env.MONGODB_URI||'mongodb://localhost:27017/start_contest')
  .then(async ()=>{
    console.log('✅ MongoDB 已连接');
    
    const SnapshotService = require('./services/snapshotService');
    const RankingService  = require('./services/rankingService');
    const ActivityService = require('./services/activityService');
    const QuantScheduler  = require('./services/quantScheduler');
    
    console.log('[QuantMonitor] 启动量化监控...');
    await QuantScheduler.start();
  })
  .catch(e=>console.error('❌ MongoDB 连接失败:',e));

const SnapshotService = require('./services/snapshotService');
const RankingService  = require('./services/rankingService');
const ActivityService = require('./services/activityService');
const QuantScheduler  = require('./services/quantScheduler');

cron.schedule('5 * * * *',  async()=>{ console.log('[Cron] 每小时快照...'); await SnapshotService.takeAllHourlySnapshots(); }, {timezone:'Asia/Shanghai'});
cron.schedule('10 0 1 * *', async()=>{ await RankingService.resetMonthRanking(); }, {timezone:'Asia/Shanghai'});
cron.schedule('15 0 1 1 *', async()=>{ await RankingService.resetYearRanking(); },  {timezone:'Asia/Shanghai'});

// 活动开奖定时任务
// 天天有奖：每天凌晨 0 点开奖
cron.schedule('0 0 * * *', async () => {
  console.log('[Cron] 执行天天有奖开奖...');
  try {
    await ActivityService.autoDraw('daily', 100);
  } catch (e) {
    console.error('[Cron] 天天有奖开奖失败:', e);
  }
}, { timezone: 'Asia/Shanghai' });

// 周周有奖：每周五凌晨 0 点开奖
cron.schedule('0 0 * * 5', async () => {
  console.log('[Cron] 执行周周有奖开奖...');
  try {
    await ActivityService.autoDraw('weekly', 500);
  } catch (e) {
    console.error('[Cron] 周周有奖开奖失败:', e);
  }
}, { timezone: 'Asia/Shanghai' });

const PORT = process.env.PORT||3000;
app.listen(PORT,'0.0.0.0',()=>{
  console.log(`🚀 服务: http://0.0.0.0:${PORT}`);
  console.log(`🔧 管理后台: http://0.0.0.0:${PORT}/admin.html`);
});
