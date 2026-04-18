import { FeishuMessageEvent } from '../types/index.js';
import { extractUrl, fetchPageContent } from '../services/cdp.js';
import { downloadFeishuImage, sendReply } from '../services/feishu.js';
import { createNoteRecord } from '../services/bitable.js';
import { getNotesByDate } from '../services/doc.js';
import { setProfile } from '../store/profile.js';
import { processWithAI, isTagReply } from './ai.js';
import { setLastEvent, setLastInbound, log } from '../utils/logger.js';
import { PipelineContext } from '../utils/pipeline-context.js';

// 触发背景更新的前缀，用户发送「记住：xxx」即可更新 system prompt 里的个人背景
const PROFILE_UPDATE_RE = /^(记住[：:]\s*|更新背景[：:]\s*)/;

export interface ParsedMessage {
  openId: string;
  content: string;
  sourceUrl?: string;
  imageKey?: string;
  msgType: string;
}

export function parseFeishuMessage(event: FeishuMessageEvent): ParsedMessage | null {
  const message = event.message;
  if (!message) return null;
  const openId = event.sender.sender_id.open_id;

  if (message.message_type === 'text') {
    const parsed = JSON.parse(message.content);
    const text = parsed.text;
    const url = extractUrl(text);
    return url ? { openId, content: text, sourceUrl: url, msgType: 'text+url' } : { openId, content: text, msgType: 'text' };
  }

  if (message.message_type === 'image') {
    const parsed = JSON.parse(message.content);
    return { openId, content: '[图片]', imageKey: parsed.image_key, msgType: 'image' };
  }

  return null;
}

export async function handleFeishuMessage(event: FeishuMessageEvent) {
  const senderId = event.sender?.sender_id?.open_id || 'unknown';
  const ctx = new PipelineContext('recv', { senderId, source: 'feishu' });

  try {
    // ── Step 1: 解析消息
    const parsed = await ctx.step('parseMessage', () => parseFeishuMessage(event));
    if (!parsed) { ctx.done({ level: 'warn', action: 'recv', message: '不支持的消息类型' }); return; }

    setLastEvent();
    setLastInbound();

    // ── Step 2: 检查背景信息更新指令（「记住：xxx」）
    const profileMatch = parsed.content?.match(PROFILE_UPDATE_RE);
    if (profileMatch) {
      const newProfile = parsed.content.slice(profileMatch[0].length).trim();
      setProfile(newProfile);
      await sendReply(parsed.openId, { text: `✅ 已更新你的背景信息，下次打标签时会参考：\n\n${newProfile}` });
      ctx.done({ action: 'recv.profile_update', message: `背景已更新（${newProfile.slice(0, 40)}）` });
      return;
    }

    // ── Step 3: 检查标签/归档回复
    if (parsed.content && isTagReply(parsed.content)) {
      const { handleUserReply } = await import('./ai.js');
      const handled = await ctx.step('handleTagReply', () => handleUserReply(parsed.openId, parsed.content));
      if (handled) { ctx.done({ action: 'recv.reply_confirm', message: '标签/归档确认处理完毕' }); return; }
    }

    let aiContent = parsed.content;
    let imageBase64: string | undefined;

    // ── Step 4: 内容获取（图片下载 或 URL 抓取）
    if (parsed.imageKey) {
      imageBase64 = await ctx.step('downloadImage', () => downloadFeishuImage(parsed.imageKey!));
    } else if (parsed.sourceUrl) {
      const page = await ctx.step('fetchPage', () => fetchPageContent(parsed.sourceUrl!));
      aiContent = page.content || parsed.content;
    }

    const now = new Date();
    const diaryDate = now.toISOString().split('T')[0];

    // ── Step 5: 写入多维表格
    const recordId = await ctx.step('createNoteRecord', () =>
      createNoteRecord({ content: aiContent, created_at: now.toISOString(), diary_date: diaryDate })
    );

    // ── Step 6: 获取今日已有笔记（失败不影响主流程）
    let todayNotes: { time: string; content: string; tags: string[] }[] = [];
    try {
      const rawNotes = await ctx.step('getTodayNotes', () => getNotesByDate(diaryDate));
      todayNotes = (rawNotes as Array<{ fields?: { content?: string; tags?: string[]; created_at?: number } }>)
        .map(n => ({
          time: n.fields?.created_at ? new Date(n.fields.created_at * 1000).toISOString().slice(11, 16) : '',
          content: n.fields?.content || '',
          tags: Array.isArray(n.fields?.tags) ? n.fields.tags : [],
        }))
        .filter(n => n.content);
    } catch {
      log({ level: 'warn', action: 'recv', message: '获取今日上下文失败，降级为空列表' });
    }

    // ── Step 7: 异步调用 AI 处理
    ctx.done({ action: 'recv.pipeline_start', recordId, preview: aiContent.slice(0, 60), message: `当日笔记交AI处理，上下文 ${todayNotes.length} 条` });

    processWithAI(recordId, aiContent, parsed.openId, todayNotes, imageBase64).catch((err) => {
      ctx.fail(err, { recordId, action: 'ai_pipeline_error' });
    });

  } catch (err) {
    ctx.fail(err, { action: 'recv.error' });
  }
}
