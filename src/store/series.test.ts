/**
 * series.ts — 语义专题匹配测试
 *
 * 匹配逻辑已改为 Claude 语义判断，测试通过 mock httpClient 模拟 Claude 响应，
 * 验证系统对三种置信度（confident / ask / none）的处理是否正确。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

vi.mock('../utils/http-client.js', () => ({
  httpClient: { post: vi.fn() },
  getBreaker: vi.fn(() => ({
    canExecute: () => true,
    reportSuccess: vi.fn(),
    reportFailure: vi.fn(),
    status: 'closed',
  })),
}));

vi.mock('../services/feishu.js', () => ({ getTenantToken: vi.fn().mockResolvedValue('fake_token') }));

import { httpClient } from '../utils/http-client.js';
import { matchAndArchiveSeries } from './series.js';

const TEST_DIR = path.resolve('data');
const TEST_FILE = path.join(TEST_DIR, 'series-config.json');

// 模拟 Claude 返回不同置信度结果
function mockClaude(match: string | null, confidence: 'confident' | 'ask' | 'none') {
  vi.mocked(httpClient.post).mockImplementation((url: string) => {
    if (String(url).includes('/v1/messages')) {
      return Promise.resolve({
        content: [{ type: 'text', text: JSON.stringify({ match, confidence }) }],
      }) as any;
    }
    return Promise.resolve({ code: 0 }) as any;
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  if (!fs.existsSync(TEST_DIR)) fs.mkdirSync(TEST_DIR, { recursive: true });
  fs.writeFileSync(TEST_FILE, JSON.stringify({
    series: [
      { name: 'AI编程', doc_token: 'tok_ai', keywords: ['Claude', 'AI'] },
      { name: '产品思考', doc_token: 'tok_product', keywords: ['产品', 'PM'] },
    ],
  }), 'utf-8');
});

describe('置信度处理', () => {
  it('Claude 返回 none → ArchiveResult.none=true', async () => {
    mockClaude(null, 'none');
    const r = await matchAndArchiveSeries('rec_1', '今天吃了火锅真香', '');
    expect(r.none).toBe(true);
    expect(r.confident).toBe(false);
    expect(r.ask).toBe(false);
  });

  it('Claude 返回 ask → ArchiveResult.ask=true，附带 seriesName', async () => {
    mockClaude('产品思考', 'ask');
    const r = await matchAndArchiveSeries('rec_2', '产品经理做用户研究是核心工作', '');
    expect(r.ask).toBe(true);
    expect(r.confident).toBe(false);
    expect(r.seriesName).toBe('产品思考');
  });

  it('Claude 返回 confident → ArchiveResult.confident=true，触发归档', async () => {
    mockClaude('AI编程', 'confident');
    const r = await matchAndArchiveSeries('rec_3', 'Claude Code 是 Anthropic 出的 AI 编程工具', '');
    expect(r.confident).toBe(true);
    expect(r.ask).toBe(false);
    expect(r.seriesName).toBe('AI编程');
    expect(r.archive).toBeDefined();
  });
});

describe('边界情况', () => {
  it('空配置 → none（不调用 Claude）', async () => {
    fs.writeFileSync(TEST_FILE, JSON.stringify({ series: [] }), 'utf-8');
    const r = await matchAndArchiveSeries('rec_x', '任何内容', '');
    expect(r.none).toBe(true);
    expect(vi.mocked(httpClient.post)).not.toHaveBeenCalled();
  });

  it('Claude 返回不存在的专题名 → none', async () => {
    mockClaude('不存在的专题', 'confident');
    const r = await matchAndArchiveSeries('rec_y', '内容', '');
    expect(r.none).toBe(true);
  });

  it('match=null 时直接 none，不管 confidence', async () => {
    mockClaude(null, 'ask');
    const r = await matchAndArchiveSeries('rec_z', '内容', '');
    expect(r.none).toBe(true);
  });
});
