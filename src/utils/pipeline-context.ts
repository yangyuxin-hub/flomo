/**
 * PipelineContext — 执行链路追踪
 *
 * 每个请求创建一条链路，所有 step 的进入/离开/耗时/结果全部记录。
 * 异常时自动 capture 全链路状态，持久化到 JSONL，方便事后定位问题。
 *
 * 用法：
 *   const ctx = new PipelineContext('ai_process', { recordId, senderId });
 *   ctx.step('parseMessage', () => parseMessage(event));
 *   ctx.step('callClaude', () => callClaude(content));
 *   ctx.done(); // 正常结束
 *
 * 或用 async/await：
 *   ctx.step('parseMessage', async () => { ... });
 *
 * 异常自动捕获：
 *   try {
 *     ctx.step('callClaude', () => { throw new Error('rate limit'); });
 *   } catch(e) { ctx.done({ level: 'error', action: 'pipeline.error', message: e.message }); }
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as http from 'node:http';

const LOG_DIR = path.resolve('logs');
const LOG_FILE = path.join(LOG_DIR, 'traces.jsonl');
const ERRORS_FILE = path.join(LOG_DIR, 'errors.jsonl');

// ── Types ──────────────────────────────────────────────────────────────────────

export interface PipelineStep {
  name: string;
  startedAt: string;   // ISO timestamp
  endedAt?: string;
  durationMs?: number;
  success: boolean;
  result?: string;     // 简短描述：成功/失败原因
  error?: string;      // 错误信息（失败时）
}

export interface PipelineRecord {
  traceId: string;
  action: string;          // pipeline.start / pipeline.done / pipeline.error
  startedAt: string;
  endedAt?: string;
  durationMs?: number;
  steps: PipelineStep[];
  // 元数据（由调用方传入）
  recordId?: string;
  senderId?: string;
  preview?: string;
  // 最终结果
  level?: 'info' | 'warn' | 'error';
  message?: string;
}

// ── PipelineContext ────────────────────────────────────────────────────────────

export class PipelineContext {
  private traceId: string;
  private action: string;
  private steps: PipelineStep[] = [];
  private startedAt: Date;
  private metadata: Record<string, unknown>;
  private _currentStep: PipelineStep | null = null;

  constructor(
    action: string,
    metadata: Record<string, unknown> = {}
  ) {
    this.traceId = nanoid(16);
    this.action = action;
    this.startedAt = new Date();
    this.metadata = metadata;
  }

  get id(): string {
    return this.traceId;
  }

  // 同步或异步 step（自动检测返回值类型）
  step<T>(name: string, fn: () => T | Promise<T>): T | Promise<T> {
    const step: PipelineStep = {
      name,
      startedAt: new Date().toISOString(),
      success: true,
    };
    this._currentStep = step;
    this.steps.push(step);

    try {
      const result = fn();
      if (result instanceof Promise) {
        return (result.then((val) => {
          this._finishStep(step, true, fmtResult(val));
          this._currentStep = null;
          return val;
        }).catch((err: unknown) => {
          this._finishStep(step, false, String(err));
          this._currentStep = null;
          throw err;
        })) as T;
      } else {
        this._finishStep(step, true, fmtResult(result));
        this._currentStep = null;
        return result;
      }
    } catch (err: unknown) {
      this._finishStep(step, false, String(err));
      this._currentStep = null;
      throw err;
    }
  }

  private _finishStep(step: PipelineStep, success: boolean, result?: string) {
    step.endedAt = new Date().toISOString();
    step.durationMs = new Date(step.endedAt).getTime() - new Date(step.startedAt).getTime();
    step.success = success;
    step.result = result;
    if (!success) {
      step.error = result;
    }
  }

  /**
   * 正常结束：将完整链路写入 JSONL
   */
  done(meta: Record<string, unknown> = {}) {
    const record = this._buildRecord('pipeline.done', 'info', meta);
    this._write(record);
    return record;
  }

  /**
   * 出错结束：写入 errors.jsonl，保留完整链路
   */
  fail(error: unknown, meta: Record<string, unknown> = {}) {
    const record = this._buildRecord('pipeline.error', 'error', {
      ...meta,
      errorMessage: String(error),
    });
    this._write(record);
    this._writeError(record);
    return record;
  }

  private _buildRecord(
    action: string,
    level: 'info' | 'error',
    extra: Record<string, unknown>
  ): PipelineRecord {
    const now = new Date();
    return {
      traceId: this.traceId,
      action,
      startedAt: this.startedAt.toISOString(),
      endedAt: now.toISOString(),
      durationMs: now.getTime() - this.startedAt.getTime(),
      steps: [...this.steps],
      level,
      ...this.metadata,
      ...extra,
    };
  }

  private _write(record: PipelineRecord) {
    ensureDir(LOG_DIR);
    fs.appendFileSync(LOG_FILE, JSON.stringify(record) + '\n');
  }

  private _writeError(record: PipelineRecord) {
    ensureDir(LOG_DIR);
    fs.appendFileSync(ERRORS_FILE, JSON.stringify(record) + '\n');
  }

  /** 返回供日志展示的摘要 */
  toSummary(): string {
    const failed = this.steps.filter((s) => !s.success);
    const lines = this.steps.map((s) => {
      const icon = s.success ? '✓' : '✗';
      const dur = s.durationMs != null ? ` ${s.durationMs}ms` : '';
      return `  ${icon} ${s.name}${dur}${s.error ? ` — ${s.error}` : ''}`;
    });
    return [
      `traceId=${this.traceId}`,
      ...lines,
      failed.length ? `  ❌ 共 ${failed.length} 个 step 失败` : '  ✅ 全部成功',
    ].join('\n');
  }
}

// ── 工具函数 ──────────────────────────────────────────────────────────────────

function ensureDir(dir: string) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function fmtResult(val: unknown): string {
  if (val === undefined) return 'void';
  if (val === null) return 'null';
  if (typeof val === 'string') return val.slice(0, 80);
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  try { return JSON.stringify(val).slice(0, 120); } catch { return String(val); }
}

function nanoid(size: number): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let id = '';
  const buf = new Uint8Array(size);
  crypto.getRandomValues(buf);
  for (let i = 0; i < size; i++) {
    id += chars[buf[i] % chars.length];
  }
  return id;
}

// ── 读取链路记录 ───────────────────────────────────────────────────────────────

export function getRecentTraces(n = 50): PipelineRecord[] {
  if (!fs.existsSync(LOG_FILE)) return [];
  const lines = fs.readFileSync(LOG_FILE, 'utf8').trim().split('\n').filter(Boolean);
  return lines.slice(-n)
    .map((l) => { try { return JSON.parse(l) as PipelineRecord; } catch { return null; } })
    .filter(Boolean) as PipelineRecord[];
}

export function getRecentErrors(n = 50): PipelineRecord[] {
  if (!fs.existsSync(ERRORS_FILE)) return [];
  const lines = fs.readFileSync(ERRORS_FILE, 'utf8').trim().split('\n').filter(Boolean);
  return lines.slice(-n)
    .map((l) => { try { return JSON.parse(l) as PipelineRecord; } catch { return null; } })
    .filter(Boolean) as PipelineRecord[];
}

export function getTraceById(traceId: string): PipelineRecord | null {
  const files = [LOG_FILE, ERRORS_FILE];
  for (const file of files) {
    if (!fs.existsSync(file)) continue;
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean);
    for (const line of lines) {
      try {
        const rec = JSON.parse(line) as PipelineRecord;
        if (rec.traceId === traceId) return rec;
      } catch { /* skip */ }
    }
  }
  return null;
}

// ── HTTP 链路查询 API（供 status 页调用）────────────────────────────────────

export function startTraceApi(port = 18791) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', `http://localhost:${port}`);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');

    if (url.pathname === '/traces') {
      const n = parseInt(url.searchParams.get('n') || '50');
      res.end(JSON.stringify(getRecentTraces(n)));
      return;
    }
    if (url.pathname === '/errors') {
      const n = parseInt(url.searchParams.get('n') || '50');
      res.end(JSON.stringify(getRecentErrors(n)));
      return;
    }
    if (url.pathname === '/trace') {
      const id = url.searchParams.get('id');
      if (!id) { res.statusCode = 400; res.end(JSON.stringify({ error: 'missing id' })); return; }
      const rec = getTraceById(id);
      if (!rec) { res.statusCode = 404; res.end(JSON.stringify({ error: 'not found' })); return; }
      res.end(JSON.stringify(rec));
      return;
    }

    res.statusCode = 404;
    res.end(JSON.stringify({ error: 'not found' }));
  });
  server.listen(port, '127.0.0.1', () => {
    console.log(`🔍 链路追踪 API: http://127.0.0.1:${port}\n`);
  });
  return server;
}
