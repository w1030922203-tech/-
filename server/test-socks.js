const net = require('net');

const ports = [1234, 4001, 4301, 4310, 5283, 9210];

console.log('测试 SOCKS5 代理端口...\n');

ports.forEach(port => {
  const socket = new net.Socket();
  socket.setTimeout(2000);
  
  socket.on('connect', () => {
    // 发送 SOCKS5 握手请求
    socket.write(Buffer.from([0x05, 0x01, 0x00])); // VER=5, NMETHODS=1, METHODS=NO AUTH
  });
  
  socket.on('data', (data) => {
    if (data.length >= 2 && data[0] === 0x05) {
      console.log(`端口 ${port} 响应 SOCKS5 握手!`);
    }
    socket.destroy();
  });
  
  socket.on('timeout', () => {
    socket.destroy();
  });
  
  socket.on('error', () => {
    // 忽略错误
  });
  
  socket.connect(port, '127.0.0.1');
});

setTimeout(() => {
  console.log('\n测试完成');
  process.exit(0);
}, 3000);
