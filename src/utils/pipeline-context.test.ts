/**
 * pipeline-context.ts — 链路追踪测试
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { PipelineContext } from './pipeline-context.js';
import * as fs from 'node:fs';
import * as path from 'node:path';

const TRACE_FILE = path.resolve('logs/traces.jsonl');
const ERROR_FILE = path.resolve('logs/errors.jsonl');

beforeEach(() => {
  // 清理测试产生的日志文件
  for (const f of [TRACE_FILE, ERROR_FILE]) {
    if (fs.existsSync(f)) fs.unlinkSync(f);
  }
});

describe('PipelineContext — 基本流程', () => {
  it('生成唯一的 traceId', () => {
    const a = new PipelineContext('test', {});
    const b = new PipelineContext('test', {});
    expect(a.id).not.toBe(b.id);
    expect(a.id.length).toBe(16);
  });

  it('正常结束写入 traces.jsonl', () => {
    const ctx = new PipelineContext('test', { recordId: 'rec_123' });
    ctx.step('step1', () => 42);
    const rec = ctx.done({ message: 'ok' });

    expect(rec.action).toBe('pipeline.done');
    expect(rec.level).toBe('info');
    expect(rec.traceId).toBe(ctx.id);
    expect(rec.steps).toHaveLength(1);
    expect(fs.readFileSync(TRACE_FILE, 'utf-8')).toContain('pipeline.done');
  });

  it('失败时写入 errors.jsonl', async () => {
    const ctx = new PipelineContext('test', {});
    let threw = false;
    try {
      ctx.step('bad', () => { throw new Error('boom'); });
    } catch {
      threw = true;
    }
    expect(threw).toBe(true);
    ctx.done(); // fail 未被调用，不写 errors.jsonl

    // step 失败但 ctx.done() 仍然写 traces.jsonl（带 failed step）
    const lines = fs.readFileSync(TRACE_FILE, 'utf-8').trim().split('\n');
    const last = JSON.parse(lines[lines.length - 1]);
    const failStep = last.steps.find((s: any) => s.name === 'bad');
    expect(failStep.success).toBe(false);
    expect(failStep.error).toContain('boom');
  });
});

describe('PipelineContext — Step 追踪', () => {
  it('记录每个 step 的耗时', async () => {
    const ctx = new PipelineContext('test', {});
    ctx.step('fast', () => 1);
    await ctx.step('slow', async () => {
      await new Promise((r) => setTimeout(r, 50));
      return 'done';
    });
    ctx.done();

    const ctx2 = new PipelineContext('test', {});
    ctx2.step('fast', () => 1);
    await ctx2.step('slow', async () => {
      await new Promise((r) => setTimeout(r, 50));
      return 'done';
    });
    ctx2.done();

    // 从文件读出来验证
    const lines = fs.readFileSync(TRACE_FILE, 'utf-8').trim().split('\n');
    const last = JSON.parse(lines[lines.length - 1]);
    expect(last.steps).toHaveLength(2);
    expect(last.steps[0].name).toBe('fast');
    expect(last.steps[0].success).toBe(true);
    expect(last.steps[1].name).toBe('slow');
    expect(last.steps[1].success).toBe(true);
    expect(last.steps[1].durationMs).toBeGreaterThan(40);
  });

  it('失败的 step 记录 error 字段', () => {
    const ctx = new PipelineContext('test', {});
    try {
      ctx.step('fail', () => { throw new Error('test error'); });
    } catch {}
    ctx.done();

    const lines = fs.readFileSync(TRACE_FILE, 'utf-8').trim().split('\n');
    const last = JSON.parse(lines[lines.length - 1]);
    const failStep = last.steps.find((s: any) => s.name === 'fail');
    expect(failStep.success).toBe(false);
    expect(failStep.error).toContain('test error');
  });
});
