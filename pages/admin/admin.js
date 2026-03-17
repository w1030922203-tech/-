// admin.js
const app = getApp();

Page({
  data: {
    isAdmin: false,
    adminPassword: '',
    loading: false,
    activeTab: 'pending',   // pending / all / earnings / activity

    users: [],
    pendingUsers: [],
    allUsers: [],

    // 收益管理
    earningsUsers: [],
    editEarnings: null,    // { userId, nickname, currentEarnings, newAmount }

    // 活动管理
    activityTab: 'daily',  // daily / weekly
    dailyParticipants: [],
    weeklyParticipants: [],
    winners: [],
    drawAmount: '100',
    winnerType: 'random',  // random / virtual
    virtualNickname: '',

    // 统计
    stats: { total: 0, pending: 0, approved: 0, rejected: 0 }
  },

  onLoad() {
    // 检查是否已经是管理员（会话有效期内）
    const adminToken = wx.getStorageSync('adminToken');
    const adminExpiry = wx.getStorageSync('adminExpiry');
    if (adminToken && adminExpiry && Date.now() < adminExpiry) {
      this.setData({ isAdmin: true });
      this.loadAll();
    }
  },

  onInput(e) {
    this.setData({ adminPassword: e.detail.value });
  },

  async login() {
    if (!this.data.adminPassword) {
      wx.showToast({ title: '请输入密码', icon: 'none' });
      return;
    }
    this.setData({ loading: true });
    try {
      const res = await app.request({
        url: '/admin/login',
        method: 'POST',
        data: { password: this.data.adminPassword }
      });
      if (res.success) {
        // 保存管理员 Token，8小时有效
        wx.setStorageSync('adminToken', res.adminToken);
        wx.setStorageSync('adminExpiry', Date.now() + 8 * 3600 * 1000);
        this.setData({ isAdmin: true, adminPassword: '' });
        this.loadAll();
      } else {
        wx.showToast({ title: res.message || '密码错误', icon: 'none' });
      }
    } catch (e) {
      wx.showToast({ title: '网络错误', icon: 'none' });
    } finally {
      this.setData({ loading: false });
    }
  },

  logout() {
    wx.removeStorageSync('adminToken');
    wx.removeStorageSync('adminExpiry');
    this.setData({ isAdmin: false, adminPassword: '', users: [], pendingUsers: [], allUsers: [] });
  },

  async loadAll() {
    try {
      const [usersRes, statsRes] = await Promise.all([
        this.adminRequest('/admin/users'),
        this.adminRequest('/admin/stats')
      ]);
      const users = usersRes.users || [];
      this.setData({
        allUsers: users,
        pendingUsers: users.filter(u => u.status === 'pending'),
        earningsUsers: users.filter(u => u.status === 'approved'),
        stats: statsRes
      });
    } catch (e) {
      wx.showToast({ title: '加载失败', icon: 'none' });
    }
  },

  // 带 adminToken 的请求
  adminRequest(url, method = 'GET', data = {}) {
    const adminToken = wx.getStorageSync('adminToken');
    return new Promise((resolve, reject) => {
      wx.request({
        url: `${app.globalData.serverUrl}${url}`,
        method,
        data,
        header: {
          'Content-Type': 'application/json',
          'x-admin-token': adminToken
        },
        success: r => {
          if (r.statusCode === 401) {
            this.logout();
            reject(new Error('会话过期'));
          } else {
            resolve(r.data);
          }
        },
        fail: reject
      });
    });
  },

  switchTab(e) {
    const tab = e.currentTarget.dataset.tab;
    this.setData({ activeTab: tab });
    if (tab === 'activity') {
      this.loadActivityData();
    }
  },

  // 加载活动数据
  async loadActivityData() {
    try {
      const [dailyRes, weeklyRes, winnersRes] = await Promise.all([
        this.adminRequest('/activity/participants?type=daily'),
        this.adminRequest('/activity/participants?type=weekly'),
        this.adminRequest('/activity/winners?limit=20')
      ]);
      this.setData({
        dailyParticipants: dailyRes.participants || [],
        weeklyParticipants: weeklyRes.participants || [],
        winners: winnersRes.winners || []
      });
    } catch (e) {
      console.error('[Activity] load error:', e);
    }
  },

  // 切换活动类型
  switchActivityTab(e) {
    this.setData({ activityTab: e.currentTarget.dataset.tab });
  },

  // 输入奖金
  onDrawAmountInput(e) {
    this.setData({ drawAmount: e.detail.value });
  },

  // 切换中奖方式
  onWinnerTypeChange(e) {
    this.setData({ winnerType: e.detail.value });
  },

  onVirtualNicknameInput(e) {
    this.setData({ virtualNickname: e.detail.value });
  },

  // 执行开奖
  async doDraw() {
    const { activityTab, drawAmount, winnerType, virtualNickname } = this.data;
    
    if (winnerType === 'virtual' && !virtualNickname) {
      wx.showToast({ title: '请输入虚拟用户昵称', icon: 'none' });
      return;
    }

    const confirm = await new Promise(resolve =>
      wx.showModal({
        title: '确认开奖',
        content: `确定要进行${activityTab === 'daily' ? '天天有奖' : '周周有奖'}开奖吗？奖金：$${drawAmount}`,
        success: resolve
      })
    );
    if (!confirm.confirm) return;

    try {
      const res = await this.adminRequest('/activity/draw', 'POST', {
        type: activityTab,
        amount: parseFloat(drawAmount) || 100,
        winnerType,
        virtualNickname: winnerType === 'virtual' ? virtualNickname : undefined
      });

      if (res.success) {
        wx.showToast({ 
          title: `开奖成功！${res.winner.userId ? '真实用户' : '虚拟用户'}：${res.winner.nickname}`, 
          icon: 'success',
          duration: 2000
        });
        // 刷新数据
        this.loadActivityData();
      } else {
        wx.showToast({ title: res.message || '开奖失败', icon: 'none' });
      }
    } catch (e) {
      console.error('[Draw] error:', e);
      wx.showToast({ title: '开奖失败，请重试', icon: 'none' });
    }
  },

  // 审核用户
  async reviewUser(e) {
    const { userid, action } = e.currentTarget.dataset;
    const actionText = action === 'approve' ? '通过' : '拒绝';

    let rejectReason = '';
    if (action === 'reject') {
      const modal = await new Promise(resolve =>
        wx.showModal({ title: '填写拒绝原因', editable: true, placeholderText: '请输入拒绝原因', success: resolve })
      );
      if (!modal.confirm) return;
      rejectReason = modal.content || '';
    } else {
      const confirm = await new Promise(resolve =>
        wx.showModal({ title: `确认${actionText}？`, confirmText: actionText, success: resolve })
      );
      if (!confirm.confirm) return;
    }

    try {
      await this.adminRequest('/admin/review', 'POST', {
        userId: userid,
        action,
        rejectReason
      });
      wx.showToast({ title: `已${actionText}`, icon: 'success' });
      this.loadAll();
    } catch (e) {
      wx.showToast({ title: '操作失败', icon: 'none' });
    }
  },

  // 打开收益编辑
  openEarningsEdit(e) {
    const user = this.data.earningsUsers.find(u => u.userId === e.currentTarget.dataset.userid);
    this.setData({
      editEarnings: {
        userId: user.userId,
        nickname: user.nickname,
        currentEarnings: user.earnings || 0,
        newAmount: ''
      }
    });
  },

  onEarningsInput(e) {
    this.setData({ 'editEarnings.newAmount': e.detail.value });
  },

  async saveEarnings() {
    const { userId, newAmount, nickname } = this.data.editEarnings;
    const amount = parseFloat(newAmount);
    if (isNaN(amount)) {
      wx.showToast({ title: '请输入有效金额', icon: 'none' });
      return;
    }
    const confirm = await new Promise(resolve =>
      wx.showModal({
        title: '确认修改收益',
        content: `将 ${nickname} 的收益设置为 $${amount}`,
        success: resolve
      })
    );
    if (!confirm.confirm) return;
    try {
      await this.adminRequest('/admin/earnings', 'POST', { userId, amount });
      wx.showToast({ title: '已更新', icon: 'success' });
      this.setData({ editEarnings: null });
      this.loadAll();
    } catch (e) {
      wx.showToast({ title: '操作失败', icon: 'none' });
    }
  },

  cancelEarningsEdit() {
    this.setData({ editEarnings: null });
  },

  onRefresh() {
    this.loadAll();
  }
});
