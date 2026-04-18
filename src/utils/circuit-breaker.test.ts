/**
 * circuit-breaker.ts — 熔断器状态机测试
 * 不 mock：CircuitBreaker 纯本地逻辑，直接测试真实类
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { CircuitBreaker } from './circuit-breaker.js';

let breaker: CircuitBreaker;

beforeEach(() => {
  breaker = new CircuitBreaker({ name: 'test', threshold: 3, resetMs: 1000 });
});

describe('初始状态', () => {
  it('默认 closed，可执行', () => {
    expect(breaker.status).toBe('closed');
    expect(breaker.canExecute()).toBe(true);
  });
});

describe('连续失败 → 打开熔断', () => {
  it('未达阈值仍可执行', () => {
    breaker.reportFailure();
    breaker.reportFailure();
    expect(breaker.status).toBe('closed');
    expect(breaker.canExecute()).toBe(true);
  });

  it('达到阈值后熔断打开', () => {
    breaker.reportFailure();
    breaker.reportFailure();
    breaker.reportFailure();
    expect(breaker.status).toBe('open');
    expect(breaker.canExecute()).toBe(false);
  });

  it('熔断打开后 reportSuccess 无效', () => {
    breaker.reportFailure();
    breaker.reportFailure();
    breaker.reportFailure();
    breaker.reportSuccess();
    expect(breaker.status).toBe('open');
    expect(breaker.canExecute()).toBe(false);
  });
});

describe('HALF_OPEN 探测', () => {
  it('resetMs 后自动进入 half_open', async () => {
    breaker.reportFailure();
    breaker.reportFailure();
    breaker.reportFailure();
    expect(breaker.status).toBe('open');
    await new Promise((r) => setTimeout(r, 1050));
    expect(breaker.status).toBe('half_open');
    expect(breaker.canExecute()).toBe(true);
  });

  it('half_open 成功 → 回到 closed', async () => {
    breaker.reportFailure();
    breaker.reportFailure();
    breaker.reportFailure();
    await new Promise((r) => setTimeout(r, 1050));
    expect(breaker.canExecute()).toBe(true);
    breaker.reportSuccess();
    expect(breaker.status).toBe('closed');
    expect(breaker.stats.failureCount).toBe(0);
  });

  it('half_open 失败 → 回到 open', async () => {
    breaker.reportFailure();
    breaker.reportFailure();
    breaker.reportFailure();
    await new Promise((r) => setTimeout(r, 1050));
    breaker.reportFailure();
    expect(breaker.status).toBe('open');
  });
});

describe('reset()', () => {
  it('强制重置到 closed', () => {
    breaker.reportFailure();
    breaker.reportFailure();
    breaker.reportFailure();
    expect(breaker.status).toBe('open');
    breaker.reset();
    expect(breaker.status).toBe('closed');
    expect(breaker.stats.failureCount).toBe(0);
    expect(breaker.canExecute()).toBe(true);
  });
});

describe('stats', () => {
  it('返回正确的监控信息', () => {
    breaker.reportFailure();
    const stats = breaker.stats;
    expect(stats.name).toBe('test');
    expect(stats.state).toBe('closed');
    expect(stats.failureCount).toBe(1);
    expect(stats.lastFailureAt).not.toBeNull();
  });
});
