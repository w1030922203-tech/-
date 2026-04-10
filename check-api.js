const { NodeSSH } = require('node-ssh');

async function run() {
  const ssh = new NodeSSH();
  await ssh.connect({ host: '43.160.240.179', username: 'ubuntu', password: 'Wf950210', readyTimeout: 120000 });

  console.log('=== Try detail endpoint with more param names ===');
  const r1 = await ssh.execCommand(`cd /home/ubuntu/start-contest/server && node --input-type=commonjs -e "
    const axios = require('axios');
    (async () => {
      const base = 'https://www.binance.com/bapi/futures/v1/friendly/future/copy-trade/lead-portfolio/detail';
      const params = [
        { portfolioLeadId: '4751838302089254401' },
        { leadId: '4751838302089254401' },
        { traderPortfolioId: '4751838302089254401' },
        { id: '4751838302089254401' },
        { leadPortfolioId: 4751838302089254401 },
        { portfolioId: 4751838302089254401 },
        { leadPortfolioId: '4751838302089254401', tradeType: 'PERPETUAL' },
        { leadPortfolioId: '4751838302089254401', type: 'FUTURES' },
        { leadPortfolioId: '4751838302089254401', portfolioType: 'FUTURES' },
        { encryptedUid: '4751838302089254401' },
        { traderId: '4751838302089254401' },
      ];
      for (const p of params) {
        try {
          const res = await axios.post(base, p, {
            headers: { 'Content-Type': 'application/json', 'Origin': 'https://www.binance.com', 'Referer': 'https://www.binance.com/en/copy-trading/lead-detail/4751838302089254401' }
          });
          console.log('OK:', JSON.stringify(p));
          console.log(JSON.stringify(res.data, null, 2).substring(0, 3000));
          break;
        } catch(e) { console.log('FAIL:', JSON.stringify(p), '=>', e.response?.status, e.response?.data?.message || ''); }
      }
    })();
  " 2>&1`, { execOptions: { timeout: 30000 } });
  console.log(r1.stdout);

  console.log('=== Try GET request for detail ===');
  const r2 = await ssh.execCommand(`cd /home/ubuntu/start-contest/server && node --input-type=commonjs -e "
    const axios = require('axios');
    (async () => {
      const urls = [
        'https://www.binance.com/bapi/futures/v1/friendly/future/copy-trade/lead-portfolio/detail?leadPortfolioId=4751838302089254401',
        'https://www.binance.com/bapi/futures/v1/friendly/future/copy-trade/lead-portfolio/detail?portfolioId=4751838302089254401',
        'https://www.binance.com/bapi/futures/v1/friendly/future/copy-trade/lead-portfolio/detail/4751838302089254401',
      ];
      for (const url of urls) {
        try {
          const res = await axios.get(url, {
            headers: { 'Origin': 'https://www.binance.com', 'Referer': 'https://www.binance.com/en/copy-trading/lead-detail/4751838302089254401' }
          });
          console.log('OK:', url.split('detail').pop());
          console.log(JSON.stringify(res.data, null, 2).substring(0, 3000));
        } catch(e) { console.log('FAIL:', url.split('detail').pop(), '=>', e.response?.status, e.response?.data?.message || ''); }
      }
    })();
  " 2>&1`, { execOptions: { timeout: 30000 } });
  console.log(r2.stdout);

  console.log('=== Try fetching Binance copy trading page JS ===');
  const r3 = await ssh.execCommand(`curl -s 'https://www.binance.com/en/copy-trading/lead-detail/4751838302089254401' 2>&1 | head -c 5000`, { execOptions: { timeout: 15000 } });
  console.log(r3.stdout.substring(0, 2000));

  ssh.dispose();
}

run().catch(e => console.error(e));
