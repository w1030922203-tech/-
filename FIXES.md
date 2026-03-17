# 修复内容说明

## 商业逻辑修复（最重要）

### register.js/wxml/wxss — 完全重写
**问题：** 注册流程没有展示推荐链接，用户绕过你的推荐直接注册，你无法赚佣金。

**修复：** 
- Step 1 选择交易所后，强制展示该平台的专属推荐链接
- 一键复制按钮（点击后变绿色"已复制"）
- 清晰的操作步骤引导
- 点击"已注册完成"时弹窗确认「已通过专属链接注册」
- Step 3 审核通过后引导直接去配置 API

**你需要做的：** 把 register.js 里的 `YOUR_BINANCE_REF_CODE` 等占位符替换为你的真实推荐码：
```js
referralUrl: 'https://accounts.binance.com/register?ref=你的推荐码',
referralUrl: 'https://www.okx.com/join/你的推荐码',
referralUrl: 'https://www.htx.com/invite/zh-cn/1f?invite_code=你的推荐码',
referralUrl: 'https://www.gate.io/signup/你的推荐码',
```

---

## 代码Bug修复

### snapshotService.js
**问题：** `ApiConfig.model.find()` 写法错误，导致每日快照完全失败，收益率数据无法生成。
**修复：** 改为 `ApiConfig.find()`

### server/routes/user.js
**问题：** `/user/stats` 返回 `{success, data}` 嵌套结构，但 profile.js 直接 `setData({stats: res})`，导致竞赛数据全部错误。
**修复：** 直接返回扁平数据结构

### server/index.js
**问题：** activity 路由被注释掉，天天有奖功能完全不可用。
**修复：** 取消注释

### profile.js
**问题：** `loadStats()` 拿到数据后没有合并月排名数据。
**修复：** 并行请求 stats 和 my-rank，合并后 setData

### admin.html
**问题：** 原版只有基础展示，功能不完整。
**修复：** 完整重写，支持：待审核列表、一键通过/拒绝（带默认拒绝原因）、全部用户表、收益管理、会话持久化

---

## 新增

### server/routes/activity.js
原来被注释，现在实现了完整的活动逻辑：
- 天天参与记录（每日去重）
- 周周奖参与记录（需2个邀请）
- 邀请人数统计
- 中奖记录展示

---

## 上线前必须检查

- [ ] `pages/register/register.js` 替换4个推荐链接的占位符
- [ ] `app.js` 的 `serverUrl` 改为正式服务器地址（必须HTTPS）
- [ ] `server/.env` 设置强密码的 `ADMIN_PASSWORD` 和 `JWT_SECRET`
- [ ] 服务器配置HTTPS证书
- [ ] 微信小程序后台添加服务器域名白名单
