# 光合视界 — 微信小程序

多平台数据可视化工具。系统每日自动快照用户数据，统计月榜/年榜/总榜数据走势，月榜前三名获得 1700 积分奖励，年榜前三名获得 17000 积分奖励。

---

## 功能概览

| 功能 | 说明 |
|------|------|
| 月度活动 | 月内统计≥25 天方可参与，每月 1 日清零，前三名 1000/500/200 积分 |
| 年度活动 | 年内统计≥250 天方可参与，每年 1 月 1 日清零，前三名 10000/5000/2000 积分 |
| 总榜 | 永久累计，不清零，按历史总数据走势排名 |
| 数据看板 | 每日快照持仓，折线图展示数据走势，完整快照历史 |
| 排行榜 | 领奖台 Top3 展示 + 完整分页列表，可查看详细数据 |
| API 配置 | 支持币安/欧意/火币/Gate.io，AES 加密存储 |
| 管理后台 | 审核注册用户、管理奖励余额，JWT 会话 8 小时有效 |

---

## 项目结构

```
crypto-contest/
├── app.js / app.json / app.wxss    # 小程序全局
├── pages/
│   ├── index/          # 首页（竞赛数据摘要）
│   ├── ranking/        # 排行榜（月/年/总三榜）
│   ├── assets/         # 资产详情（持仓+图表+快照）
│   ├── profile/        # 我的（状态Banner，非Modal）
│   ├── register/       # 注册（真实wx.login）
│   ├── api-config/     # API配置
│   ├── activity/       # 天天有奖
│   ├── notifications/  # 通知（真实接口）
│   └── admin/          # 管理后台
└── server/
    ├── index.js            # Express 入口 + 定时任务
    ├── models/             # MongoDB 模型
    │   ├── User.js
    │   ├── AssetSnapshot.js    # 每日资产快照
    │   └── index.js            # ApiConfig + RankingRecord
    ├── routes/
    │   ├── auth.js         # 微信登录/注册
    │   ├── ranking.js      # 排行榜接口
    │   ├── assets.js       # 资产接口
    │   ├── admin.js        # 管理接口
    │   └── apiConfig.js    # API Key 管理
    ├── services/
    │   ├── snapshotService.js   # 每日快照 + 收益率计算
    │   ├── rankingService.js    # 榜单计算 + 清零
    │   └── exchangeService.js  # 四大交易所 API 对接
    ├── middleware/auth.js
    └── utils/crypto.js     # AES 加密工具
```

---

## 快速开始

### 1. 配置小程序

打开 `app.js`，将 `serverUrl` 改为你的服务器地址：

```js
serverUrl: 'https://your-domain.com/api'
```

### 2. 服务端环境

```bash
cd server
cp .env.example .env
# 编辑 .env，填写以下配置：
# WX_APPID / WX_SECRET    — 微信小程序后台获取
# MONGODB_URI             — MongoDB 连接串
# JWT_SECRET              — 随机长字符串
# ENCRYPTION_KEY          — 32字符加密密钥
# ADMIN_PASSWORD          — 管理员登录密码
# ADMIN_TOKEN             — 管理员会话Token（随机字符串）

npm install
npm start
```

### 3. 启动定时任务

服务启动后自动注册三个 cron 任务（Asia/Shanghai 时区）：

| 任务 | 时间 | 说明 |
|------|------|------|
| 每日快照 | 00:05 | 拉取所有用户资产，计算收益率 |
| 月榜清零 | 每月1日 00:10 | 月收益率清零 |
| 年榜清零 | 每年1月1日 00:15 | 年收益率清零 |

---

## 收益率计算逻辑

```
月收益率 = (今日总资产 - 本月第一次快照资产) / 本月第一次快照资产 × 100%
年收益率 = (今日总资产 - 本年第一次快照资产) / 本年第一次快照资产 × 100%
总收益率 = (今日总资产 - 历史第一次快照资产) / 历史第一次快照资产 × 100%
```

**参赛资格判定：**
- 月榜：本月已统计快照天数 ≥ 25 天
- 年榜：本年已统计快照天数 ≥ 250 天
- 总榜：无限制

**充值资金处理：**
收益率基于「第一次快照的资产」作为本金，充值会导致本金增加，建议在首页/资产页提示用户充值会影响收益率基准。

---

## 安全设计

- API Key 使用 AES-256-CBC 加密存储，不明文保存
- 用户认证使用 JWT（30天有效期）
- 管理员会话独立 Token，8小时有效，不与用户 JWT 混用
- 服务端所有接口有权限中间件保护

---

## 数据模型

**AssetSnapshot（每日快照）**
```
userId + date  → 唯一索引
totalAssets    → USDT总资产
holdings[]     → 各币持仓
dailyRate      → 日收益率
cumRate        → 累计收益率
monthRate      → 月收益率
yearRate       → 年收益率
```

**RankingRecord（排名记录，每日更新）**
```
monthRate / monthDays    → 月榜
yearRate  / yearDays     → 年榜
totalRate / totalDays    → 总榜
totalAssets              → 当前资产
```

---

## 上线 Checklist

- [ ] 替换 `app.js` 中的 `serverUrl`
- [ ] 配置小程序合法域名（服务器域名加入白名单）
- [ ] 填写 `.env` 所有必要环境变量
- [ ] MongoDB 开启认证，生产环境禁止 0.0.0.0 监听
- [ ] 服务端开启 HTTPS（微信小程序强制要求）
- [ ] 测试所有交易所 API 连接
- [ ] 管理员密码设置为强密码
- [ ] 上线前手动触发一次快照，验证数据正确性
