const { NodeSSH } = require('node-ssh');
const path = require('path');

async function deploy() {
  const ssh = new NodeSSH();
  await ssh.connect({
    host: '43.160.240.179',
    username: 'ubuntu',
    password: 'Wf950210',
    readyTimeout: 120000
  });
  console.log('SSH connected');

  const base = 'd:/fixed-start-contest';
  const remoteBase = '/home/ubuntu/start-contest';
  const wwwBase = '/var/www';

  const serverFiles = [
    ['server/services/traderCrawlerService.js', `${remoteBase}/server/services/traderCrawlerService.js`],
    ['server/services/traderSyncService.js', `${remoteBase}/server/services/traderSyncService.js`],
    ['server/services/snapshotService.js', `${remoteBase}/server/services/snapshotService.js`],
    ['server/models/User.js', `${remoteBase}/server/models/User.js`],
    ['server/routes/partner.js', `${remoteBase}/server/routes/partner.js`],
    ['server/routes/auth.js', `${remoteBase}/server/routes/auth.js`],
    ['server/routes/admin.js', `${remoteBase}/server/routes/admin.js`],
    ['server/routes/user.js', `${remoteBase}/server/routes/user.js`],
    ['server/routes/ranking.js', `${remoteBase}/server/routes/ranking.js`],
    ['server/routes/assets.js', `${remoteBase}/server/routes/assets.js`],
    ['server/services/rankingService.js', `${remoteBase}/server/services/rankingService.js`],
    ['server/public/admin.html', `${remoteBase}/server/public/admin.html`],
  ];

  const miniappFiles = [
    ['pages/partner/partner.js', `${wwwBase}/pages/partner/partner.js`],
    ['pages/partner/partner.wxml', `${wwwBase}/pages/partner/partner.wxml`],
    ['pages/partner/partner.wxss', `${wwwBase}/pages/partner/partner.wxss`],
    ['pages/index/index.js', `${wwwBase}/pages/index/index.js`],
    ['pages/index/index.wxml', `${wwwBase}/pages/index/index.wxml`],
    ['pages/index/index.wxss', `${wwwBase}/pages/index/index.wxss`],
    ['pages/register/register.js', `${wwwBase}/pages/register/register.js`],
    ['pages/register/register.wxml', `${wwwBase}/pages/register/register.wxml`],
    ['pages/user-detail/user-detail.js', `${wwwBase}/pages/user-detail/user-detail.js`],
    ['pages/user-detail/user-detail.wxml', `${wwwBase}/pages/user-detail/user-detail.wxml`],
  ];

  const allFiles = [...serverFiles, ...miniappFiles];

  for (const [local, remote] of allFiles) {
    const localPath = path.join(base, local);
    try {
      await ssh.putFile(localPath, remote);
      console.log(`✅ ${local} -> ${remote}`);
    } catch(e) {
      console.error(`❌ ${local}: ${e.message}`);
    }
  }

  console.log('\n--- Syntax check ---');
  const checks = [
    `${remoteBase}/server/services/traderCrawlerService.js`,
    `${remoteBase}/server/services/traderSyncService.js`,
    `${remoteBase}/server/models/User.js`,
    `${remoteBase}/server/routes/partner.js`,
    `${remoteBase}/server/routes/auth.js`,
    `${remoteBase}/server/routes/admin.js`,
    `${remoteBase}/server/routes/user.js`,
    `${remoteBase}/server/services/rankingService.js`,
  ];
  for (const f of checks) {
    const r = await ssh.execCommand(`node --check ${f} 2>&1`);
    if (r.stderr || r.stdout.includes('SyntaxError')) {
      console.error(`❌ Syntax error in ${f}:`, r.stderr || r.stdout);
    } else {
      console.log(`✅ ${path.basename(f)} OK`);
    }
  }

  console.log('\n--- Restarting server ---');
  const r1 = await ssh.execCommand(`cd ${remoteBase} && pm2 restart start-contest --update-env 2>&1`);
  console.log(r1.stdout || r1.stderr);

  console.log('\n--- Waiting for server ---');
  await new Promise(r => setTimeout(r, 5000));

  console.log('\n--- Verify API ---');
  const r2 = await ssh.execCommand(`curl -s --max-time 10 "http://localhost:3000/api/ranking/top3" 2>&1 | head -c 500`);
  console.log('Top3 API:', r2.stdout);

  const r3 = await ssh.execCommand(`curl -s --max-time 10 -X POST "http://localhost:3000/api/admin/login" -H "Content-Type: application/json" -d '{"password":"Wf950210"}' 2>&1`);
  console.log('Admin login:', r3.stdout.includes('success') ? '✅ OK' : '❌ FAIL');

  ssh.dispose();
  console.log('\n✅ Deploy complete!');
}

deploy().catch(e => { console.error('Deploy failed:', e); process.exit(1); });
