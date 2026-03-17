// 生成 gfhfgj 的登录 token
const jwt = require('jsonwebtoken');

const userId = 'oj1Uz3f6etWyDAhyUYEGjUs_e578';
const secret = 'your_jwt_secret_change_this_to_something_long_and_random_123456789';
const token = jwt.sign({ openid: userId }, secret, { expiresIn: '30d' });

console.log('用户: gfhfgj');
console.log('User ID:', userId);
console.log('\nToken:');
console.log(token);
console.log('\n请在小程序中替换 storage 中的 token 为这个值');
