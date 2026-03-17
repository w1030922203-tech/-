const net = require('net');

const ports = [1080, 7890, 10808, 1090, 8388, 7070, 8080, 8118, 1234, 4001, 4301, 4310, 5283, 5354, 9210, 9410];

console.log('检测本地端口...\n');

let checked = 0;
ports.forEach(port => {
  const socket = new net.Socket();
  socket.setTimeout(500);
  
  socket.on('connect', () => {
    console.log(`端口 ${port} 开放`);
    socket.destroy();
    checked++;
    if (checked === ports.length) process.exit(0);
  });
  
  socket.on('timeout', () => {
    socket.destroy();
    checked++;
    if (checked === ports.length) process.exit(0);
  });
  
  socket.on('error', () => {
    checked++;
    if (checked === ports.length) process.exit(0);
  });
  
  socket.connect(port, '127.0.0.1');
});

setTimeout(() => {
  console.log('\n检测完成');
  process.exit(0);
}, 3000);
