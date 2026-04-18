/**
 * CircuitBreaker — 熔断器
 *
 * 状态机：
 *   CLOSED     → 正常运行，失败计数累计
 *   OPEN       → 熔断打开，所有请求直接拒绝（不调 API）
 *   HALF_OPEN  → 探测状态，允许 1 个请求通过探测
 *
 * 配置：
 *   threshold  — 连续失败多少次后打开熔断（默认 5）
 *   resetMs    — 熔断打开后多少毫秒进入 HALF_OPEN（默认 30000）
 *   halfOpenMax— HALF_OPEN 状态下允许通过的最大请求数（默认 1）
 */

export type CircuitState = 'closed' | 'open' | 'half_open';

export interface CircuitBreakerOptions {
  name: string;
  threshold?: number;    // 连续失败 N 次后打开
  resetMs?: number;      // OPEN 持续时间
  halfOpenMax?: number;  // HALF_OPEN 最多允许几个请求通过
}

export class CircuitBreaker {
  private state: CircuitState = 'closed';
  private failureCount = 0;
  private lastFailureAt = 0;
  private halfOpenAllowed = 0;

  readonly name: string;
  readonly threshold: number;
  readonly resetMs: number;
  readonly halfOpenMax: number;

  constructor(opts: CircuitBreakerOptions) {
    this.name = opts.name;
    this.threshold = opts.threshold ?? 5;
    this.resetMs = opts.resetMs ?? 30_000;
    this.halfOpenMax = opts.halfOpenMax ?? 1;
  }

  get status(): CircuitState {
    this._checkTransition();
    return this.state;
  }

  get stats() {
    return {
      name: this.name,
      state: this.status,
      failureCount: this.failureCount,
      lastFailureAt: this.lastFailureAt ? new Date(this.lastFailureAt).toISOString() : null,
    };
  }

  /**
   * 判断当前请求是否允许发出。
   * CLOSED：允许 → 调用方执行请求后必须 reportSuccess / reportFailure
   * OPEN/HALF_OPEN：不允许
   */
  canExecute(): boolean {
    this._checkTransition();
    if (this.state === 'closed') return true;
    if (this.state === 'open') return false;
    // half_open：只允许有限请求通过
    return this.halfOpenAllowed < this.halfOpenMax;
  }

  /** 成功后调用 */
  reportSuccess() {
    if (this.state === 'half_open') {
      this._reset();
    } else {
      this.failureCount = 0;
    }
  }

  /** 失败后调用 */
  reportFailure() {
    this.failureCount++;
    this.lastFailureAt = Date.now();

    if (this.state === 'half_open') {
      // 探测失败，重新打开
      this.state = 'open';
      this.halfOpenAllowed = 0;
    } else if (this.failureCount >= this.threshold) {
      this.state = 'open';
    }
  }

  /** 强制重置 */
  reset() {
    this._reset();
  }

  private _reset() {
    this.state = 'closed';
    this.failureCount = 0;
    this.lastFailureAt = 0;
    this.halfOpenAllowed = 0;
  }

  /** 检查是否需要从 OPEN → HALF_OPEN */
  private _checkTransition() {
    if (this.state !== 'open') return;
    const elapsed = Date.now() - this.lastFailureAt;
    if (elapsed >= this.resetMs) {
      this.state = 'half_open';
      this.halfOpenAllowed = 0;
    }
  }
}

// ── 全局熔断器注册表 ─────────────────────────────────────────────────────────

type BreakerMap = Map<string, CircuitBreaker>;

const breakers: BreakerMap = new Map();

export function getBreaker(name: string, opts?: Omit<CircuitBreakerOptions, 'name'>): CircuitBreaker {
  if (!breakers.has(name)) {
    breakers.set(name, new CircuitBreaker({ name, ...opts }));
  }
  return breakers.get(name)!;
}

/** 导出当前所有熔断器状态（供调试/监控） */
export function getAllBreakers(): Array<{ name: string; state: CircuitState; failureCount: number; lastFailureAt: string | null }> {
  return [...breakers.values()].map((b) => b.stats);
}
