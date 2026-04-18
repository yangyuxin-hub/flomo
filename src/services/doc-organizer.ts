import { getSeriesConfig } from '../store/series.js';
import { getTenantToken } from './feishu.js';
import { httpClient } from '../utils/http-client.js';
import { log } from '../utils/logger.js';

// 读取专题文档全部内容
async function getDocContent(docToken: string): Promise<string> {
  const token = await getTenantToken();
  const res = await httpClient.get<{ data?: { items?: Array<{ text?: { elements?: Array<{ text_run?: { content?: string } }> } }> } }>(
    `/docx/v1/documents/${docToken}/blocks`,
    { service: 'feishu-doc', headers: { Authorization: `Bearer ${token}` }, timeout: 15_000, retries: 1 },
  );
  const texts: string[] = [];
  for (const block of res.data?.items || []) {
    if (block.text) {
      const t = block.text.elements?.map((e) => e.text_run?.content || '').join('') || '';
      if (t.trim()) texts.push(t);
    }
  }
  return texts.join('\n');
}

// 用 AI 整理文档内容
async function organizeWithAI(content: string): Promise<string> {
  const res = await httpClient.post<{ content: unknown[] }>(
    `${process.env.ANTHROPIC_BASE_URL}/v1/messages`,
    {
      model: 'claude-sonnet-4-6',
      max_tokens: 2048,
      messages: [{
        role: 'user',
        content: `以下是一个专题知识库的内容（按时间顺序排列的零散笔记）。\n请重新整理成有体系的知识结构：合并重复内容、提炼核心观点、按主题分组、形成清晰层次。\n\n原始内容：\n${content}\n\n请直接输出整理后的内容（Markdown 格式）。`,
      }],
    },
    {
      service: 'claude',
      headers: { 'Content-Type': 'application/json', 'x-api-key': process.env.ANTHROPIC_AUTH_TOKEN!, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
      timeout: 90_000,
      retries: 3,
    },
  );
  const textArr = Array.isArray(res.content) ? res.content : [res.content];
  const textObj = textArr.find((c: any) => c.type === 'text') || textArr.find((c: any) => typeof c === 'string');
  return (typeof textObj === 'string' ? textObj : (textObj as any)?.text) || '';
}

// 追加整理后的内容到文档末尾
async function appendToDoc(docToken: string, content: string) {
  const token = await getTenantToken();
  const paragraphs = content.split('\n\n');
  const children: unknown[] = [];

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('# ')) {
      children.push({ block_type: 1, heading1: { elements: [{ text_run: { content: trimmed.replace(/^# \s*/, '') } }] } });
    } else if (trimmed.startsWith('## ')) {
      children.push({ block_type: 3, heading2: { elements: [{ text_run: { content: trimmed.replace(/^## \s*/, '') } }] } });
    } else {
      children.push({ block_type: 2, text: { elements: [{ text_run: { content: trimmed } }], style: null } });
    }
  }

  if (children.length > 0) {
    await httpClient.post(
      `/docx/v1/documents/${docToken}/blocks/root/children`,
      { children },
      { service: 'feishu-doc', headers: { Authorization: `Bearer ${token}` }, timeout: 15_000, retries: 2 },
    );
  }
}

export async function organizeAllSeries() {
  const config = getSeriesConfig();
  for (const s of config) {
    log({ level: 'info', action: 'organize_series', detail: `整理专题: ${s.name}` });
    const content = await getDocContent(s.doc_token);
    if (!content.trim()) {
      log({ level: 'warn', action: 'organize_series', detail: `文档为空，跳过` });
      continue;
    }
    const organized = await organizeWithAI(content);
    log({ level: 'info', action: 'organize_series', detail: `AI 整理完成，字数: ${organized.length}` });
    await appendToDoc(s.doc_token, `\n\n---\n\n## 整理后的结构\n\n${organized}`);
    log({ level: 'info', action: 'organize_series', detail: `已追加到文档末尾` });
  }
  log({ level: 'info', action: 'organize_series', detail: `全部专题整理完成` });
}
