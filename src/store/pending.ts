/**
 * PendingStore — 待确认队列持久化
 *
 * 用户回复确认（专题 / 标签）存在内存 Map 里，服务重启就丢失。
 * 这个模块：
 * 1. 持久化到 JSON 文件，重启后自动恢复
 * 2. 自动过期清理（默认 24h 过期）
 * 3. 线程安全（写入前先写临时文件再 rename）
 *
 * 存储格式：
 * {
 *   "ou_xxx": { "recordId": "...", "content": "...", "timestamp": 171333..., "askSeries": "..." },
 *   ...
 * }
 */

import * as fs from 'node:fs';
import * as path from 'node:path';

const STORE_DIR = path.resolve('data');
const STORE_FILE = path.join(STORE_DIR, 'pending-queue.json');

// ── 数据结构 ─────────────────────────────────────────────────────────────────

export interface PendingItem {
  recordId: string;
  content: string;
  imageBase64?: string;
  timestamp: number;   // Date.now()
  askSeries?: string;   // 有值 = 专题确认，无值 = 标签确认
}

// 内存缓存（避免每次都读文件）
const cache = new Map<string, PendingItem>();

// ── 初始化：加载已有记录，过期清理 ────────────────────────────────────────────

function loadStore(): Map<string, PendingItem> {
  if (!fs.existsSync(STORE_FILE)) return new Map();
  try {
    const raw = JSON.parse(fs.readFileSync(STORE_FILE, 'utf-8')) as Record<string, PendingItem>;
    const alive = new Map<string, PendingItem>();
    const now = Date.now();
    let cleaned = 0;
    for (const [k, v] of Object.entries(raw)) {
      if (now - v.timestamp < EXPIRE_MS) {
        alive.set(k, v);
      } else {
        cleaned++;
      }
    }
    if (cleaned > 0) _writeStore(alive);
    return alive;
  } catch {
    return new Map();
  }
}

// 启动时加载一次
for (const [k, v] of loadStore()) {
  cache.set(k, v);
}

// ── 写文件 ────────────────────────────────────────────────────────────────────

function _writeStore(data: Map<string, PendingItem>) {
  if (!fs.existsSync(STORE_DIR)) {
    fs.mkdirSync(STORE_DIR, { recursive: true });
  }
  const tmp = STORE_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(data), null, 2), 'utf-8');
  fs.renameSync(tmp, STORE_FILE);
}

// ── CRUD 操作 ─────────────────────────────────────────────────────────────────

export const pendingStore = {
  get(openId: string): PendingItem | undefined {
    return cache.get(openId);
  },

  set(openId: string, item: PendingItem): void {
    cache.set(openId, item);
    _writeStore(cache);
  },

  delete(openId: string): void {
    cache.delete(openId);
    _writeStore(cache);
  },

  has(openId: string): boolean {
    return cache.has(openId);
  },

  /** 清理所有过期记录，返回清理数量 */
  cleanExpired(): number {
    const now = Date.now();
    let cleaned = 0;
    for (const [k, v] of cache) {
      if (now - v.timestamp >= EXPIRE_MS) {
        cache.delete(k);
        cleaned++;
      }
    }
    if (cleaned > 0) _writeStore(cache);
    return cleaned;
  },

  /** 返回当前所有未过期的待确认项 */
  entries(): IterableIterator<[string, PendingItem]> {
    return cache.entries();
  },

  get size(): number {
    return cache.size;
  },
};

// ── 过期时间配置 ───────────────────────────────────────────────────────────────

const EXPIRE_MS = 24 * 60 * 60 * 1000; // 24 小时

// ── 定时清理（每小时执行一次）───────────────────────────────────────────────

setInterval(() => {
  const n = pendingStore.cleanExpired();
  if (n > 0) {
    console.log(`[pending-store] 清理了 ${n} 条过期待确认记录`);
  }
}, 60 * 60 * 1000);
