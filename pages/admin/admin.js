// admin.js
const app = getApp();

Page({
  data: {
    isAdmin: false,
    adminPassword: '',
    loading: false,
    activeTab: 'pending',   // pending / all / earnings / network / activity

    users: [],
    pendingUsers: [],
    allUsers: [],

    // 收益管理
    earningsUsers: [],
    editEarnings: null,    // { userId, nickname, currentEarnings, newAmount }
    editAssets: null,      // { userId, nickname, currentAssets, newAmount }

    // 代理网络
    networkData: [],
    networkStats: { totalUsers: 0, rootUsers: 0 },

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
        earningsUsers: users,  // 显示所有用户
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
    } else if (tab === 'network') {
      this.loadNetworkData();
    } else if (tab === 'withdraw') {
      this.loadWithdrawData();
    }
  },

  // 加载积分兑换数据
  async loadWithdrawData() {
    try {
      const res = await this.adminRequest('/admin/withdrawals?status=pending');
      this.setData({ withdrawals: res || [] });
    } catch (e) {
      console.error('[Withdraw] load error:', e);
      wx.showToast({ title: '加载失败', icon: 'none' });
    }
  },

  // 审核积分兑换
  async reviewWithdrawal(e) {
    const id = e.currentTarget.dataset.id;
    const action = e.currentTarget.dataset.action;
    
    const confirm = await new Promise(resolve =>
      wx.showModal({
        title: '确认审核',
        content: action === 'approve' ? '确定通过该兑换申请吗？' : '确定拒绝该兑换申请吗？',
        confirmText: '确认',
        confirmColor: action === 'approve' ? '#10b981' : '#ef4444',
        success: resolve
      })
    );
    
    if (!confirm.confirm) return;
    
    try {
      await this.adminRequest('/admin/withdrawal-review', 'POST', { 
        id, 
        action,
        rejectReason: action === 'reject' ? '审核未通过' : ''
      });
      wx.showToast({ title: '已处理', icon: 'success' });
      this.loadWithdrawData();
    } catch (e) {
      wx.showToast({ title: '操作失败', icon: 'none' });
    }
  },

  // 加载代理网络数据
  async loadNetworkData() {
    try {
      const res = await this.adminRequest('/admin/network');
      if (res.success) {
        // 添加 expanded 属性
        const networkData = res.network.map(item => ({
          ...item,
          expanded: false
        }));
        this.setData({
          networkData,
          networkStats: {
            totalUsers: res.totalUsers,
            rootUsers: res.rootUsers
          }
        });
      }
    } catch (e) {
      console.error('[Network] load error:', e);
      wx.showToast({ title: '加载失败', icon: 'none' });
    }
  },

  // 展开/收起代理详情
  toggleNetwork(e) {
    const openid = e.currentTarget.dataset.openid;
    const networkData = this.data.networkData.map(item => {
      if (item.openid === openid) {
        return { ...item, expanded: !item.expanded };
      }
      return item;
    });
    this.setData({ networkData });
  },

  // 从代理网络页面打开收益编辑
  openEarningsEditNetwork(e) {
    const user = e.currentTarget.dataset.user;
    this.setData({
      editEarnings: {
        userId: user.openid,
        nickname: user.nickname,
        currentEarnings: user.earnings || 0,
        newAmount: ''
      }
    });
  },

  // 清除代理关系
  async clearNetwork(e) {
    const openid = e.currentTarget.dataset.openid;
    const user = this.data.networkData.find(u => u.openid === openid);
    
    const confirm = await new Promise(resolve =>
      wx.showModal({
        title: '确认清除代理关系',
        content: `确定要清除 ${user.nickname} 的代理关系吗？\n这将解除其与所有下级的邀请关系。`,
        confirmText: '确认清除',
        confirmColor: '#e74c3c',
        success: resolve
      })
    );
    if (!confirm.confirm) return;

    try {
      const res = await this.adminRequest('/admin/clear-network', 'POST', { userId: openid });
      if (res.success) {
        wx.showToast({ title: '已清除', icon: 'success' });
        this.loadNetworkData();
      } else {
        wx.showToast({ title: res.message || '操作失败', icon: 'none' });
      }
    } catch (e) {
      wx.showToast({ title: '操作失败', icon: 'none' });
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
      await this.adminRequest('/admin/update-earnings', 'POST', { userId, newAmount: amount });
      wx.showToast({ title: '已更新', icon: 'success' });
      this.setData({ editEarnings: null });
      this.loadAll();
    } catch (e) {
      wx.showToast({ title: '操作失败', icon: 'none' });
    }
  },

  // 打开修改总资产弹窗
  openAssetsEdit(e) {
    const user = e.currentTarget.dataset.user;
    this.setData({
      editAssets: {
        userId: user.openid,
        nickname: user.nickname,
        currentAssets: user.totalPoints || 0,
        newAmount: ''
      }
    });
  },

  onAssetsInput(e) {
    this.setData({ 'editAssets.newAmount': e.detail.value });
  },

  async saveAssets() {
    const { userId, newAmount, nickname } = this.data.editAssets;
    const amount = parseFloat(newAmount);
    if (isNaN(amount)) {
      wx.showToast({ title: '请输入有效金额', icon: 'none' });
      return;
    }
    const confirm = await new Promise(resolve =>
      wx.showModal({
        title: '确认修改资产',
        content: `将 ${nickname} 的总资产设置为 $${amount}`,
        success: resolve
      })
    );
    if (!confirm.confirm) return;
    try {
      await this.adminRequest('/admin/update-assets', 'POST', { userId, newAssets: amount });
      wx.showToast({ title: '已更新', icon: 'success' });
      this.setData({ editAssets: null });
      this.loadAll();
    } catch (e) {
      wx.showToast({ title: '操作失败', icon: 'none' });
    }
  },

  cancelAssetsEdit() {
    this.setData({ editAssets: null });
  },

  cancelEarningsEdit() {
    this.setData({ editEarnings: null });
  },

  onRefresh() {
    this.loadAll();
  },

  async deleteUser(e) {
    const userId = e.currentTarget.dataset.userid;
    const nickname = e.currentTarget.dataset.nickname;
    
    const confirm = await new Promise(resolve =>
      wx.showModal({
        title: '确认删除',
        content: `确定要删除用户 "${nickname}" 吗？\n此操作不可恢复！`,
        confirmText: '删除',
        confirmColor: '#e74c3c',
        success: resolve
      })
    );
    
    if (!confirm.confirm) return;
    
    try {
      await this.adminRequest('/admin/delete-user', 'POST', { userId });
      wx.showToast({ title: '已删除', icon: 'success' });
      this.loadAll();
    } catch (e) {
      wx.showToast({ title: '删除失败', icon: 'none' });
    }
  },

  async cancelParticipant(e) {
    const userId = e.currentTarget.dataset.userid;
    const type = e.currentTarget.dataset.type;
    
    const confirm = await new Promise(resolve =>
      wx.showModal({
        title: '取消参与',
        content: `确定要取消该用户的${type === 'daily' ? '天天有奖' : '周周有奖'}参与资格吗？`,
        confirmText: '确认取消',
        confirmColor: '#e74c3c',
        success: resolve
      })
    );
    
    if (!confirm.confirm) return;
    
    try {
      await this.adminRequest('/activity/cancel-participant', 'POST', { userId, type });
      wx.showToast({ title: '已取消', icon: 'success' });
      this.loadActivityData();
    } catch (e) {
      wx.showToast({ title: '操作失败', icon: 'none' });
    }
  }
});
