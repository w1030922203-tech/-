const { NodeSSH } = require('node-ssh');

async function run() {
  const ssh = new NodeSSH();
  try {
    await ssh.connect({ host: '43.160.240.179', username: 'ubuntu', password: 'Wf950210', readyTimeout: 120000 });

    console.log('=== Step 1: Deploy updated code ===');
    const deploy = await ssh.execCommand(`cd /home/ubuntu/start-contest && git add -A && git stash && git pull 2>&1 || echo "git pull done"`, { execOptions: { timeout: 30000 } });
    console.log(deploy.stdout);
    console.log(deploy.stderr);

    console.log('\n=== Step 2: Reset all trader snapshots and recalculate ===');
    const reset = await ssh.execCommand(`cd /home/ubuntu/start-contest/server && node --input-type=commonjs -e "
      const mongoose = require('mongoose');
      const AssetSnapshot = require('./models/AssetSnapshot');
      const Trader = require('./models/Trader');
      const { RankingRecord } = require('./models/index');
      
      (async () => {
        try {
          await mongoose.connect('mongodb://localhost:27017/start_contest');
          
          const traders = await Trader.find({ virtualUserId: { \\$exists: true, \\$ne: null } }).lean();
          console.log('Found ' + traders.length + ' traders with virtualUserId');
          
          for (const trader of traders) {
            const deleteResult = await AssetSnapshot.deleteMany({ userId: trader.virtualUserId });
            console.log(trader.nickname + ': deleted ' + deleteResult.deletedCount + ' snapshots');
            
            const initialAssets = trader.marginBalance || trader.totalAssets || trader.initialAssets || 10000;
            await AssetSnapshot.create({
              userId: trader.virtualUserId,
              date: 'INITIAL',
              totalAssets: initialAssets,
              holdings: [],
              netDeposit: 0,
              shares: initialAssets,
              nav: 1,
              dailyRate: 0,
              cumRate: 0
            });
            console.log(trader.nickname + ': created INITIAL snapshot with ' + initialAssets.toFixed(2));
          }
          
          await mongoose.disconnect();
          console.log('\\nDone! All trader snapshots reset.');
        } catch(e) { console.log('Error:', e.message); }
      })();
    " 2>&1`, { execOptions: { timeout: 30000 } });
    console.log(reset.stdout);
    console.log(reset.stderr);

    console.log('\n=== Step 3: Restart server ===');
    const restart = await ssh.execCommand(`cd /home/ubuntu/start-contest && pm2 restart all 2>&1`, { execOptions: { timeout: 15000 } });
    console.log(restart.stdout);

    console.log('\n=== Step 4: Wait and trigger sync ===');
    await new Promise(r => setTimeout(r, 5000));
    
    const sync = await ssh.execCommand(`curl -s 'http://localhost:3000/api/ranking/list?period=month&page=1&limit=20' 2>&1 | head -c 500`, { execOptions: { timeout: 30000 } });
    console.log(sync.stdout);

    console.log('\n=== Step 5: Wait and check results ===');
    await new Promise(r => setTimeout(r, 10000));
    
    const check = await ssh.execCommand(`cd /home/ubuntu/start-contest/server && node --input-type=commonjs -e "
      const mongoose = require('mongoose');
      const AssetSnapshot = require('./models/AssetSnapshot');
      const Trader = require('./models/Trader');
      const { RankingRecord } = require('./models/index');
      
      (async () => {
        try {
          await mongoose.connect('mongodb://localhost:27017/start_contest');
          
          const traders = await Trader.find({ virtualUserId: { \\$exists: true, \\$ne: null } }).lean();
          
          for (const trader of traders) {
            const snaps = await AssetSnapshot.find({ userId: trader.virtualUserId }).sort({ date: 1 }).lean();
            const ranking = await RankingRecord.findOne({ userId: trader.virtualUserId }).lean();
            
            console.log('\\n=== ' + trader.nickname + ' ===');
            console.log('totalAssets:', trader.totalAssets?.toFixed(2), '| marginBalance:', trader.marginBalance?.toFixed(2), '| initialAssets:', trader.initialAssets?.toFixed(2));
            console.log('Snapshots: ' + snaps.length);
            for (const s of snaps) {
              console.log('  date:', s.date, '| totalAssets:', s.totalAssets?.toFixed(2), '| nav:', s.nav?.toFixed(6), '| cumRate:', s.cumRate?.toFixed(4), '| monthRate:', s.monthRate?.toFixed(4), '| yearRate:', s.yearRate?.toFixed(4));
            }
            if (ranking) {
              console.log('Ranking: monthRate=' + ranking.monthRate?.toFixed(4) + ', yearRate=' + ranking.yearRate?.toFixed(4) + ', totalRate=' + ranking.totalRate?.toFixed(4));
            }
          }
          
          await mongoose.disconnect();
        } catch(e) { console.log('Error:', e.message); }
      })();
    " 2>&1`, { execOptions: { timeout: 30000 } });
    console.log(check.stdout);

    ssh.dispose();
  } catch(e) {
    console.error('SSH Error:', e.message);
  }
}

run();
