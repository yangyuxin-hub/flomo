import { readFileSync, existsSync } from 'fs';
import { join } from 'path';
import { getTenantToken } from '../services/feishu.js';
import { httpClient } from '../utils/http-client.js';
import { log } from '../utils/logger.js';

const SERIES_CONFIG = join(process.cwd(), 'data', 'series-config.json');

const CLAUDE_BASE = () => process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com';
const CLAUDE_KEY = () => process.env.ANTHROPIC_AUTH_TOKEN!;

// ── 专题配置 ──────────────────────────────────────────────────────────────────

export interface SeriesItem {
  name: string;
  doc_token: string;
  keywords?: string[];       // 可选：作为 Claude 的语义参考提示
  description?: string;      // 可选：专题的自然语言描述
}

export function getSeriesConfig(): SeriesItem[] {
  if (!existsSync(SERIES_CONFIG)) return [];
  return JSON.parse(readFileSync(SERIES_CONFIG, 'utf-8')).series || [];
}

// ── 归档结果 ──────────────────────────────────────────────────────────────────

export interface ArchiveResult {
  seriesName?: string;
  confident: boolean;
  ask: boolean;
  none: boolean;
  archive?: { seriesName: string; noteContent: string; archivedAt: string };
}

// ── Claude 语义匹配 ───────────────────────────────────────────────────────────

async function claudeMatchSeries(
  content: string,
  summary: string,
  config: SeriesItem[],
): Promise<{ match: string | null; confidence: 'confident' | 'ask' | 'none' }> {
  const seriesList = config.map(s => {
    const hints: string[] = [];
    if (s.description) hints.push(s.description);
    if (s.keywords?.length) hints.push(`关键词参考：${s.keywords.join('、')}`);
    return `- ${s.name}${hints.length ? `（${hints.join('；')}）` : ''}`;
  }).join('\n');

  const res = await httpClient.post<{ content: unknown[] }>(
    `${CLAUDE_BASE()}/v1/messages`,
    {
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 128,
      messages: [{
        role: 'user',
        content: `你是笔记分类助手。用户的专题列表：\n${seriesList}\n\n笔记：${content}${summary ? `\n摘要：${summary}` : ''}\n\n判断这条笔记是否属于某个专题。只回 JSON：\n{"match": "专题名" 或 null, "confidence": "confident"或"ask"或"none"}\n- confident = 内容明显属于该专题\n- ask = 可能属于，需用户确认\n- none = 不属于任何专题`,
      }],
    },
    {
      service: 'claude',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': CLAUDE_KEY(),
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      timeout: 15_000,
      retries: 2,
    },
  );

  const text = extractText(res.content);
  const jsonMatch = text.match(/\{[\s\S]*?\}/);
  if (!jsonMatch) throw new Error('Claude series match 返回格式异常: ' + text);
  return JSON.parse(jsonMatch[0]);
}

function extractText(content: unknown): string {
  const arr = Array.isArray(content) ? content : [content];
  const obj = arr.find((c: unknown) => (c as any)?.type === 'text') || arr.find((c: unknown) => typeof c === 'string');
  if (typeof obj === 'string') return obj;
  return (obj as any)?.text || '';
}

// ── 归档到专题文档 ────────────────────────────────────────────────────────────

async function archiveToSeries(series: SeriesItem, content: string, summary: string) {
  const token = await getTenantToken();
  await httpClient.post(
    `${process.env.FEISHU_API_BASE}/docx/v1/documents/${series.doc_token}/blocks/root/children`,
    {
      children: [{
        block_type: 2,
        text: {
          elements: [{ text_run: { content: `- ${content}\n  摘要: ${summary}` } }],
          style: null,
        },
      }],
    },
    {
      service: 'feishu-doc',
      headers: { Authorization: `Bearer ${token}` },
      timeout: 15_000,
      retries: 2,
    },
  );
  log({ level: 'info', action: 'series_archive', detail: `写入专题「${series.name}」，doc_id=${series.doc_token.slice(0, 8)}…` });
  return { seriesName: series.name, noteContent: content, archivedAt: new Date().toISOString().split('T')[0] };
}

// ── 专题匹配入口 ──────────────────────────────────────────────────────────────

export async function matchAndArchiveSeries(
  _recordId: string,
  content: string,
  summary: string,
): Promise<ArchiveResult> {
  const config = getSeriesConfig();
  if (!config.length) {
    log({ level: 'debug', action: 'series_match', detail: `无专题配置，跳过` });
    return { confident: false, ask: false, none: true };
  }

  const { match, confidence } = await claudeMatchSeries(content, summary, config);

  if (!match || confidence === 'none') {
    log({ level: 'debug', action: 'series_match', detail: `Claude 判定：无匹配` });
    return { confident: false, ask: false, none: true };
  }

  const series = config.find(s => s.name === match);
  if (!series) {
    log({ level: 'warn', action: 'series_match', detail: `Claude 返回未知专题名: ${match}，忽略` });
    return { confident: false, ask: false, none: true };
  }

  if (confidence === 'confident') {
    log({ level: 'info', action: 'series_match', detail: `高置信度 → 直接归档「${series.name}」` });
    const archive = await archiveToSeries(series, content, summary);
    return { seriesName: series.name, confident: true, ask: false, none: false, archive };
  }

  log({ level: 'info', action: 'series_match', detail: `低置信度 → 询问用户「${series.name}」` });
  return { seriesName: series.name, confident: false, ask: true, none: false };
}
