import { httpClient } from '../utils/http-client.js';
import { AIResult } from '../types/index.js';
import { getPreferences } from '../store/preferences.js';
import { getProfile } from '../store/profile.js';
import { log } from '../utils/logger.js';

// ── Claude API 调用 ────────────────────────────────────────────────────────────

const CLAUDE_BASE = () => process.env.ANTHROPIC_BASE_URL!;
const CLAUDE_KEY = () => process.env.ANTHROPIC_AUTH_TOKEN!;

function authHeaders(): Record<string, string> {
  return {
    'x-api-key': CLAUDE_KEY(),
    'anthropic-version': '2023-06-01',
    'anthropic-beta': 'prompt-caching-2024-07-31',
    'anthropic-dangerous-direct-browser-access': 'true',
  };
}

function jsonHeaders(): Record<string, string> {
  return { ...authHeaders(), 'Content-Type': 'application/json' };
}

// ── System 字段构建（稳定内容 → prompt cache）─────────────────────────────────
//
// 结构：固定角色定义 + 用户背景（profile） + 打标偏好（preferences）
// 这三块内容变化频率极低，加 cache_control 后相同内容 5 分钟内只计费一次。

function buildSystemBlocks(profile: string, preferences: string): object[] {
  const parts: string[] = [
    '你是一个个人笔记助手，帮助用户为笔记打标签并生成摘要。\n\n输出格式（只回 JSON，不加其他文字）：\n{"tags": ["标签1", "标签2"], "summary": "一句话摘要（50字以内）"}',
  ];
  if (profile) parts.push(`【用户背景】\n${profile}`);
  if (preferences) parts.push(`【打标偏好（过往纠正记录）】\n${preferences}`);

  return [{ type: 'text', text: parts.join('\n\n'), cache_control: { type: 'ephemeral' } }];
}

// ── 主调用入口 ────────────────────────────────────────────────────────────────

export async function callClaudeAI(
  content: string,
  todayNotes: { time: string; content: string; tags: string[] }[],
  imageBase64?: string,
  forcedTag?: string,
): Promise<AIResult> {

  // ── 强制标签路径：用户已选定标签，只需生成摘要
  if (forcedTag) {
    log({ level: 'debug', action: 'claude_call', preview: content, detail: `forcedTag=${forcedTag}，仅生成摘要` });
    const res = await httpClient.post<{ content: unknown[] }>(
      `${CLAUDE_BASE()}/v1/messages`,
      {
        model: 'claude-haiku-4-5-20251001',
        max_tokens: 256,
        system: [{ type: 'text', text: '你是笔记助手，只需生成一句话摘要（50字以内）。只回 JSON：{"tags": ["..."], "summary": "摘要"}', cache_control: { type: 'ephemeral' } }],
        messages: [{ role: 'user', content: `标签已确定为「${forcedTag}」，请为以下内容生成摘要：\n\n${content}` }],
      },
      { service: 'claude', headers: jsonHeaders(), timeout: 30_000, retries: 3 },
    );
    const text = extractText(res.content);
    const m = text.match(/\{[\s\S]*?\}/);
    if (!m) throw new Error('Claude forcedTag 返回格式异常: ' + text);
    const result = JSON.parse(m[0]);
    result.tags = [forcedTag];   // 确保 forcedTag 不被覆盖
    log({ level: 'info', action: 'claude_done', detail: `forcedTag=${forcedTag}，summary=${result.summary?.slice(0, 40)}` });
    return result;
  }

  // ── 正常路径：打标签 + 生成摘要
  const profile = getProfile();
  const preferences = getPreferences();
  const systemBlocks = buildSystemBlocks(profile, preferences);

  const contextLines = todayNotes.map((n) => `- ${n.time}: ${n.content}`).join('\n');
  const existingTags = [...new Set(todayNotes.flatMap((n) => n.tags))].join(', ');

  const userPrefix = contextLines
    ? `【今日已有笔记】\n${contextLines}\n\n已有标签：${existingTags || '暂无'}\n\n请为以下新笔记打标签（参考已有标签，避免重复），并生成摘要：\n\n`
    : `请为以下笔记打标签，并生成摘要：\n\n`;

  const messageContent: object[] = [];
  if (imageBase64) {
    messageContent.push({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: imageBase64 } });
  }
  messageContent.push({ type: 'text', text: `${userPrefix}${content}` });

  log({ level: 'debug', action: 'claude_call', preview: content.slice(0, 60), detail: `context=${todayNotes.length}条，image=${!!imageBase64}，profile=${!!profile}` });

  const model = imageBase64 ? 'claude-sonnet-4-6' : 'claude-haiku-4-5-20251001';

  const res = await httpClient.post<{ content: unknown[] }>(
    `${CLAUDE_BASE()}/v1/messages`,
    { model, max_tokens: 1024, system: systemBlocks, messages: [{ role: 'user', content: messageContent }] },
    { service: 'claude', headers: jsonHeaders(), timeout: 60_000, retries: 3 },
  );

  const text = extractText(res.content);
  const m = text.match(/\{[\s\S]*?\}/);
  if (!m) throw new Error('Claude 返回格式异常: ' + text);
  const result = JSON.parse(m[0]);
  log({ level: 'info', action: 'claude_done', detail: `tags=[${(result.tags || []).join(',')}]，summary=${(result.summary || '').slice(0, 40)}` });
  return result;
}

function extractText(content: unknown): string {
  const arr = Array.isArray(content) ? content : [content];
  const obj = arr.find((c: unknown) => (c as any)?.type === 'text') || arr.find((c: unknown) => typeof c === 'string');
  if (typeof obj === 'string') return obj;
  return (obj as any)?.text || '';
}
