import * as fs from 'node:fs';
import * as path from 'node:path';

const LOG_DIR = path.resolve('logs');
const LOG_FILE = path.join(LOG_DIR, 'commands.jsonl');
const TRACE_FILE = path.join(LOG_DIR, 'traces.jsonl');
const ERROR_FILE = path.join(LOG_DIR, 'errors.jsonl');

// ── Status ──────────────────────────────────────────────────────────────────

export interface ChannelStatus {
  running: boolean;
  lastEventAt: number | null;
  lastInboundAt: number | null;
  lastOutboundAt: number | null;
  lastError: string | null;
}

const status: ChannelStatus = {
  running: false,
  lastEventAt: null,
  lastInboundAt: null,
  lastOutboundAt: null,
  lastError: null,
};

export function getStatus(): ChannelStatus {
  return { ...status };
}

export function setRunning(val: boolean) {
  status.running = val;
}

export function setLastEvent() {
  status.lastEventAt = Date.now();
}

export function setLastInbound() {
  status.lastInboundAt = Date.now();
}

export function setLastOutbound() {
  status.lastOutboundAt = Date.now();
}

export function setLastError(msg: string) {
  status.lastError = msg;
}

// ── JSONL Log ────────────────────────────────────────────────────────────────

function ensureLogDir() {
  if (!fs.existsSync(LOG_DIR)) {
    fs.mkdirSync(LOG_DIR, { recursive: true });
  }
}

function appendLog(entry: LogEntry) {
  ensureLogDir();
  fs.appendFileSync(LOG_FILE, JSON.stringify(entry) + '\n');
}

export interface LogEntry {
  timestamp?: string;
  level?: 'info' | 'warn' | 'error' | 'debug';
  action?: string;
  senderId?: string;
  source?: string;
  message?: string;
  detail?: string;
  recordId?: string;
  duration?: number;
  steps?: string[];
  preview?: string;
}

function _writeLog(entry: Omit<LogEntry, 'timestamp'>): LogEntry {
  const full: LogEntry = { timestamp: new Date().toISOString(), ...entry };
  appendLog(full);
  const levelEmoji = { info: '📘', warn: '⚠️', error: '❌', debug: '🔍' };
  const prefix = levelEmoji[full.level || 'info'];
  const meta = [full.senderId && `from=${full.senderId.slice(0, 12)}`, full.action].filter(Boolean).join(' ');
  const dur = full.duration != null ? ` (${full.duration}ms)` : '';
  const stepStr = full.steps ? '\n   ↳ ' + full.steps.join('\n   ↳ ') : '';
  const previewStr = full.preview ? ` "${full.preview.slice(0, 60)}${full.preview.length > 60 ? '...' : ''}"` : '';
  console.log(`${prefix} [${full.timestamp?.slice(11, 19)}] ${full.action || ''}${dur}${meta ? ' ' + meta : ''}${previewStr || (full.message ? ' — ' + full.message : '')}${stepStr}`);
  return full;
}

export const log = _writeLog;

/**
 * 带计时器的 logger，调用 .done() 时自动记录 duration + steps。
 */
export function timer(action: string, meta: Partial<Omit<LogEntry, 'timestamp' | 'action' | 'duration' | 'steps'>> = {}) {
  const steps: string[] = [];
  const start = Date.now();
  const done = (entry: Partial<Omit<LogEntry, 'timestamp' | 'action' | 'duration' | 'steps'>> = {}) => {
    _writeLog({ ...meta, ...entry, action, duration: Date.now() - start, steps: [...steps] });
  };
  return { add: (s: string) => steps.push(s), step: (s: string) => steps.push(s), done, steps };
}

// ── Recent log reader ────────────────────────────────────────────────────────

export function getRecentLogs(n = 100): LogEntry[] {
  if (!fs.existsSync(LOG_FILE)) return [];
  const lines = fs.readFileSync(LOG_FILE, 'utf8').trim().split('\n').filter(Boolean);
  return lines.slice(-n).map((l) => {
    try { return JSON.parse(l) as LogEntry; } catch { return null; }
  }).filter(Boolean) as LogEntry[];
}

// ── Trace / Error reader ─────────────────────────────────────────────────────

export interface TraceStep {
  name: string;
  startedAt: string;
  endedAt?: string;
  durationMs?: number;
  success: boolean;
  result?: string;
  error?: string;
}

export interface TraceRecord {
  traceId: string;
  action: string;
  startedAt: string;
  endedAt?: string;
  durationMs?: number;
  steps: TraceStep[];
  level?: string;
  recordId?: string;
  senderId?: string;
  preview?: string;
  message?: string;
  errorMessage?: string;
}

function readJsonlLines(file: string, n: number): TraceRecord[] {
  if (!fs.existsSync(file)) return [];
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean);
  return lines.slice(-n)
    .map((l) => { try { return JSON.parse(l) as TraceRecord; } catch { return null; } })
    .filter(Boolean) as TraceRecord[];
}

export function getRecentTraces(n = 30): TraceRecord[] {
  return readJsonlLines(TRACE_FILE, n);
}

export function getRecentErrors(n = 30): TraceRecord[] {
  return readJsonlLines(ERROR_FILE, n);
}
