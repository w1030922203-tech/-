#!/bin/bash
# 服务器一键更新脚本

echo "🚀 开始更新服务器..."

# 进入项目目录
cd /var/www/crypto-contest

# 拉取最新代码
echo "📥 拉取代码..."
git pull

# 安装依赖（如果有新依赖）
echo "📦 检查依赖..."
cd server
npm install --production

# 重启服务
echo "🔄 重启服务..."
pm2 restart crypto-contest

# 查看状态
echo "✅ 查看服务状态..."
pm2 status crypto-contest

echo "🎉 更新完成！"
