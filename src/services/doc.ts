import { httpClient, resolveUrl } from '../utils/http-client.js';
import { getTenantToken } from './feishu.js';
import { log } from '../utils/logger.js';

// ── 专题归档记录结构 ──────────────────────────────────────────────────────────

export interface TopicArchive {
  seriesName: string;
  noteContent: string;
  archivedAt: string;
}

// ── 搜索当日笔记 ──────────────────────────────────────────────────────────────

export async function getNotesByDate(date: string): Promise<unknown[]> {
  const token = await getTenantToken();
  const ts = Math.floor(new Date(date).getTime() / 1000);
  const res = await httpClient.post<{ code: number; data: { items: unknown[] } }>(
    `/bitable/v1/apps/${process.env.BITABLE_APP_TOKEN}/tables/${process.env.BITABLE_TABLE_ID}/records/search`,
    {
      filter: {
        conjunction: 'and',
        conditions: [{ field_name: 'diary_date', operator: 'is', value: [ts] }],
      },
    },
    { service: 'bitable', headers: { Authorization: `Bearer ${token}` }, timeout: 15_000, retries: 2 },
  );
  if (res.code !== 0) log({ level: 'warn', action: 'bitable_query', detail: `搜索失败: ${res.code}` });
  log({ level: 'debug', action: 'bitable_query', detail: `date=${date}，找到 ${res.data.items.length} 条笔记` });
  return res.data.items;
}

// ── 生成日回顾 ────────────────────────────────────────────────────────────────

export async function generateDailyReview(
  notes: unknown[],
  topicArchives: TopicArchive[] = [],
): Promise<{ summary: string; topicUpdates: TopicArchive[] }> {
  const { callClaudeAI } = await import('./claude.js');
  const noteRecords = notes as Array<{ fields: { content?: string; tags?: string[] } }>;
  const contents = noteRecords.map((n) => n.fields.content).filter(Boolean).join('\n---\n');
  if (!contents) {
    log({ level: 'debug', action: 'daily_review', detail: `当日无笔记，跳过` });
    return { summary: '今日暂无记录。', topicUpdates: [] };
  }

  const res = await httpClient.post<{ content: unknown[] }>(
    `${process.env.ANTHROPIC_BASE_URL}/v1/messages`,
    {
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 512,
      messages: [{ role: 'user', content: `以下是一天内收集的所有笔记，请生成一段简洁的日回顾（100字以内），总结今天的核心收获和感想。\n\n${contents}` }],
    },
    {
      service: 'claude',
      headers: { 'Content-Type': 'application/json', 'x-api-key': process.env.ANTHROPIC_AUTH_TOKEN!, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
      timeout: 60_000,
      retries: 3,
    },
  );

  const textArr = Array.isArray(res.content) ? res.content : [res.content];
  const textObj = textArr.find((c: any) => c.type === 'text') || textArr.find((c: any) => typeof c === 'string');
  const text = typeof textObj === 'string' ? textObj : (textObj as any)?.text || '';
  log({ level: 'info', action: 'daily_review', detail: `日回顾生成完毕，${noteRecords.length}条笔记 → "${text.slice(0, 40)}"` });
  return { summary: text.trim(), topicUpdates: topicArchives };
}

// ── 生成文档内容 ──────────────────────────────────────────────────────────────

export function buildDiaryDocBody(
  reviewSummary: string,
  notes: unknown[],
  topicArchives: TopicArchive[] = [],
): string {
  const noteRecords = notes as Array<{ fields: { content?: string; tags?: string[] } }>;
  const today = new Date().toISOString().split('T')[0];
  const todayArchives = topicArchives.filter((a) => a.archivedAt === today);
  const topicUpdateLines: string[] = [];

  if (todayArchives.length > 0) {
    const bySeries = new Map<string, string[]>();
    for (const a of todayArchives) {
      if (!bySeries.has(a.seriesName)) bySeries.set(a.seriesName, []);
      bySeries.get(a.seriesName)!.push(a.noteContent);
    }
    for (const [seriesName, notes] of bySeries) {
      topicUpdateLines.push(`- **${seriesName}**：新增 ${notes.length} 条`);
      for (const note of notes) {
        topicUpdateLines.push(`  - ${note.slice(0, 80)}${note.length > 80 ? '...' : ''}`);
      }
    }
  }

  const noteLines = noteRecords.map(
    (n) => `- ${n.fields.content} — 标签: ${(n.fields.tags || []).join(', ') || '无'}`,
  );

  const parts: string[] = [];
  parts.push(`## 今日回顾\n${reviewSummary}`);
  if (topicUpdateLines.length > 0) parts.push(`## 专题更新\n${topicUpdateLines.join('\n')}`);
  parts.push(`## 今日笔记\n${noteLines.join('\n') || '今日暂无笔记。'}`);
  return parts.join('\n\n');
}

// ── 创建飞书文档 ──────────────────────────────────────────────────────────────

export async function createDiaryDoc(date: string, title: string, body: string): Promise<string> {
  const token = await getTenantToken();
  const docPayload: Record<string, string> = { title };
  if (process.env.DOC_FOLDER_TOKEN) docPayload.folder_token = process.env.DOC_FOLDER_TOKEN;

  const docData = await httpClient.post<{ code: number; msg?: string; data: { document: { document_id: string } } }>(
    '/docx/v1/documents',
    docPayload,
    { service: 'feishu-doc', headers: { Authorization: `Bearer ${token}` }, timeout: 15_000, retries: 2 },
  );
  if (docData.code !== 0) throw new Error(`doc create failed: ${docData.code} ${docData.msg}`);
  const docToken = docData.data.document.document_id;
  log({ level: 'debug', action: 'doc_create', detail: `创建文档「${title}」，doc_id=${docToken.slice(0, 8)}…` });

  // 获取根 block
  const blocksData = await httpClient.get<{ data?: { items?: Array<{ block_id: string; block_type: number }> } }>(
    `/docx/v1/documents/${docToken}/blocks?document_revision_id=-1`,
    { service: 'feishu-doc', headers: { Authorization: `Bearer ${token}` }, timeout: 10_000, retries: 1 },
  );
  const rootBlock = blocksData.data?.items?.find((b) => b.block_type === 1);
  if (!rootBlock) throw new Error('找不到文档根块');
  const rootBlockId = rootBlock.block_id;

  // 构建 blocks
  const lines = body.split('\n');
  const children: unknown[] = [];
  let i = 0;
  const textStyle = { bold: false, inline_code: false, italic: false, strikethrough: false, underline: false };

  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith('## ')) {
      const contentLines = [line];
      i++;
      while (i < lines.length && !lines[i].startsWith('## ')) { contentLines.push(lines[i]); i++; }
      const headingText = contentLines[0].replace(/^## \s*/, '');
      children.push({ block_type: 3, heading1: { elements: [{ text_run: { content: headingText, text_element_style: textStyle } }], style: { align: 1 } } });
      for (let j = 1; j < contentLines.length; j++) {
        if (contentLines[j].trim()) {
          children.push({ block_type: 2, text: { elements: [{ text_run: { content: contentLines[j], text_element_style: textStyle } }], style: { align: 1 } } });
        }
      }
    } else if (line.trim()) {
      children.push({ block_type: 2, text: { elements: [{ text_run: { content: line, text_element_style: textStyle } }], style: { align: 1 } } });
      i++;
    } else {
      i++;
    }
  }

  if (children.length === 0) {
    log({ level: 'debug', action: 'doc_write', detail: `文档「${title}」为空，跳过内容写入` });
    return docToken;
  }

  const writeData = await httpClient.post<{ code: number }>(
    `/docx/v1/documents/${docToken}/blocks/${rootBlockId}/children`,
    { children, index: 0 },
    { service: 'feishu-doc', headers: { Authorization: `Bearer ${token}` }, timeout: 20_000, retries: 2 },
  );
  if (writeData.code !== 0) throw new Error(`doc write failed: ${writeData.code}`);
  log({ level: 'info', action: 'doc_write', detail: `写入文档「${title}」完成，共 ${children.length} 个块` });
  return docToken;
}
