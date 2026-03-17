const net = require('net');

const commonProxies = [
  { host: '127.0.0.1', port: 7890, name: 'Clash' },
  { host: '127.0.0.1', port: 1080, name: 'Shadowsocks' },
  { host: '127.0.0.1', port: 10809, name: 'V2RayN HTTP' },
  { host: '127.0.0.1', port: 10808, name: 'V2RayN SOCKS' },
  { host: '127.0.0.1', port: 8080, name: '通用HTTP代理' },
];

function checkPort(host, port) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    socket.setTimeout(1000);
    
    socket.on('connect', () => {
      socket.destroy();
      resolve(true);
    });
    
    socket.on('error', () => {
      resolve(false);
    });
    
    socket.on('timeout', () => {
      socket.destroy();
      resolve(false);
    });
    
    socket.connect(port, host);
  });
}

async function detectProxy() {
  console.log('正在检测本地代理...\n');
  
  for (const proxy of commonProxies) {
    const isOpen = await checkPort(proxy.host, proxy.port);
    if (isOpen) {
      console.log(`✓ 检测到代理: ${proxy.name} at ${proxy.host}:${proxy.port}`);
      return `http://${proxy.host}:${proxy.port}`;
    }
  }
  
  console.log('✗ 未检测到常见代理端口');
  console.log('请手动设置 HTTPS_PROXY 环境变量');
  return null;
}

detectProxy().then(proxy => {
  if (proxy) {
    console.log(`\n建议设置: HTTPS_PROXY=${proxy}`);
  }
  process.exit(0);
});
