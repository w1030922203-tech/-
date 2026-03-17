// middleware/adminAuth.js
module.exports = (req, res, next) => {
  const adminToken = req.headers['x-admin-token'];
  const adminPassword = process.env.ADMIN_PASSWORD || 'admin123';
  const adminTokenExpected = process.env.ADMIN_TOKEN || 'admin_session_token_123456789';
  
  // 兼容旧版：支持密码或 token
  if (!adminToken || (adminToken !== adminPassword && adminToken !== adminTokenExpected)) {
    return res.status(401).json({ error: '管理员权限不足' });
  }
  
  next();
};
