const VirtualUserService = require('./virtualUserService');

class QuantMonitor {
  constructor() {
    this.running = false;
    this.monitorInterval = null;
    this.checkIntervalMs = 60000;
    this.lastExecuteTime = null;
    this.stats = {
      totalChecks: 0,
      totalTrades: 0,
      startTime: null
    };
  }

  async start() {
    if (this.running) {
      console.log('[QuantMonitor] 监控已在运行中');
      return;
    }

    console.log('[QuantMonitor] ===== 启动24小时量化监控 =====');
    
    await VirtualUserService.init();
    
    this.running = true;
    this.stats.startTime = new Date();
    
    this.monitorInterval = setInterval(async () => {
      await this.monitor();
    }, this.checkIntervalMs);

    await this.monitor();
    
    console.log('[QuantMonitor] 监控已启动，检查间隔: 60秒');
    console.log('[QuantMonitor] 虚拟用户:');
    const users = VirtualUserService.getAllVirtualUsers();
    for (const u of users) {
      console.log(`  - ${u.nickname}: ${u.strategy} (${u.style})`);
    }
  }

  stop() {
    if (this.monitorInterval) {
      clearInterval(this.monitorInterval);
      this.monitorInterval = null;
    }
    this.running = false;
    console.log('[QuantMonitor] 监控已停止');
  }

  async monitor() {
    if (!this.running) return;

    this.stats.totalChecks++;
    const now = new Date();
    
    console.log(`\n[QuantMonitor] ===== 监控检查 #${this.stats.totalChecks} =====`);
    console.log(`[QuantMonitor] 时间: ${now.toLocaleString('zh-CN')}`);

    try {
      const results = await VirtualUserService.executeAllStrategies();
      
      let totalPositions = 0;
      let totalPnL = 0;
      
      for (const r of results) {
        totalPositions += r.positionCount;
        totalPnL += r.totalPnL;
        
        if (r.positionCount > 0) {
          console.log(`[QuantMonitor] ${r.nickname}: ${r.positionCount}个持仓, 收益率=${r.totalReturn.toFixed(2)}%`);
        }
      }
      
      console.log(`[QuantMonitor] 汇总: ${totalPositions}个活跃持仓, 总盈亏=$${totalPnL.toFixed(2)}`);
      
      this.lastExecuteTime = now;

      await VirtualUserService.saveAllSnapshots();
      
    } catch (e) {
      console.error('[QuantMonitor] 监控执行失败:', e.message);
    }
  }

  async executeNow() {
    console.log('[QuantMonitor] 手动触发监控...');
    await this.monitor();
  }

  setCheckInterval(ms) {
    this.checkIntervalMs = ms;
    if (this.running) {
      clearInterval(this.monitorInterval);
      this.monitorInterval = setInterval(async () => {
        await this.monitor();
      }, this.checkIntervalMs);
      console.log(`[QuantMonitor] 检查间隔已更新: ${ms / 1000}秒`);
    }
  }

  getStatus() {
    return {
      running: this.running,
      checkIntervalMs: this.checkIntervalMs,
      lastExecuteTime: this.lastExecuteTime,
      stats: {
        ...this.stats,
        uptime: this.stats.startTime ? Date.now() - this.stats.startTime.getTime() : 0
      },
      virtualUsers: VirtualUserService.getAllVirtualUsers()
    };
  }
}

module.exports = new QuantMonitor();
