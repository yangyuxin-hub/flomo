import { callClaudeAI } from '../services/claude.js';
import { updateNoteAI } from '../services/bitable.js';
import { appendPreference } from '../store/preferences.js';
import { sendReply } from '../services/feishu.js';
import { log, setLastOutbound } from '../utils/logger.js';
import { PipelineContext } from '../utils/pipeline-context.js';
import { pendingStore } from '../store/pending.js';

// ── 主处理流程 ────────────────────────────────────────────────────────────────

export async function processWithAI(
  recordId: string,
  content: string,
  openId: string,
  todayNotes: { time: string; content: string; tags: string[] }[],
  imageBase64?: string
) {
  const ctx = new PipelineContext('ai_process', { recordId, senderId: openId, preview: content.slice(0, 60) });

  try {
    // ── Step 1: AI 打标签 + 生成摘要
    const result = await ctx.step('callClaude', () =>
      callClaudeAI(content, todayNotes, imageBase64)
    );

    // ── Step 2: 更新多维表格（标签 + 摘要）
    await ctx.step('updateNoteAI', () =>
      updateNoteAI(recordId, result.summary, result.tags)
    );

    // ── Step 3: 专题匹配
    const { matchAndArchiveSeries } = await import('../store/series.js');
    const archiveResult = await ctx.step('matchSeries', () =>
      matchAndArchiveSeries(recordId, content, result.summary)
    );

    // ── Step 4: 组装回复并发送
    let replyText: string | undefined;
    if (archiveResult.confident) {
      replyText = `✅ 已收录\n📚 已归入「${archiveResult.seriesName}」\n🏷️ ${result.tags.join(' · ')}\n📝 ${result.summary}`;
    } else if (archiveResult.ask) {
      replyText = `🤔 这条内容是否归入「${archiveResult.seriesName}」？回复 是/否`;
      pendingStore.set(openId, { recordId, content, imageBase64, timestamp: Date.now(), askSeries: archiveResult.seriesName });
    }

    if (replyText) {
      await ctx.step('sendReply', () => sendReply(openId, { text: replyText }));
      setLastOutbound();
    } else {
      await ctx.step('sendReply', () => sendReply(openId, { tags: result.tags, summary: result.summary }));
      setLastOutbound();
    }

    // ── Step 5: 更新日记文档
    try {
      const { generateDailyReview, buildDiaryDocBody, getNotesByDate, createDiaryDoc } = await import('../services/doc.js');
      const today = new Date().toISOString().split('T')[0];
      const allNotes = await ctx.step('getTodayNotes', () => getNotesByDate(today));
      const topicArchives = archiveResult.archive ? [archiveResult.archive] : [];
      const { summary: reviewSummary, topicUpdates } = await ctx.step('generateDailyReview', () =>
        generateDailyReview(allNotes, topicArchives)
      );
      const docBody = buildDiaryDocBody(reviewSummary, allNotes, topicUpdates);
      await ctx.step('createDiaryDoc', () => createDiaryDoc(`flomo_${today}`, `日记 ${today}`, docBody));
    } catch (docErr) {
      // 日记失败不影响主流程，只记录
      ctx.step('createDiaryDoc', () => { throw docErr; });
    }

    ctx.done({
      action: 'ai_process.done',
      message: `tags=[${result.tags.join(', ')}]，summary="${result.summary.slice(0, 30)}"`,
    });

  } catch (err) {
    ctx.fail(err, { action: 'ai_process.error' });
    log({ level: 'error', action: 'ai_error', recordId, senderId: openId, message: String(err) });
  }
}

// ── 用户回复处理（标签确认 / 专题确认）───────────────────────────────────────

export async function handleUserReply(openId: string, reply: string) {
  const pending = pendingStore.get(openId);
  if (!pending) return false;

  const ctx = new PipelineContext('user_reply', { senderId: openId, recordId: pending.recordId, preview: reply });

  try {
    if (pending.askSeries) {
      // ── 专题确认
      const confirm = reply.trim().toLowerCase();
      pendingStore.delete(openId);

      if (confirm === '是' || confirm === 'y' || confirm === 'yes') {
        const { matchAndArchiveSeries } = await import('../store/series.js');
        const archiveResult = await ctx.step('archiveSeries', () =>
          matchAndArchiveSeries(pending.recordId, pending.content, '')
        );
        await ctx.step('sendReply', () => sendReply(openId, { text: `✅ 已归入「${archiveResult.seriesName}」` }));
        setLastOutbound();

        if (archiveResult.archive) {
          const today = new Date().toISOString().split('T')[0];
          const { generateDailyReview, buildDiaryDocBody, getNotesByDate, createDiaryDoc } = await import('../services/doc.js');
          const archive = archiveResult.archive;
          const allNotes = await ctx.step('getTodayNotes', () => getNotesByDate(today));
          const { summary, topicUpdates } = await ctx.step('generateDailyReview', () =>
            generateDailyReview(allNotes, [archive])
          );
          await ctx.step('createDiaryDoc', () =>
            createDiaryDoc(`flomo_${today}`, `日记 ${today}`, buildDiaryDocBody(summary, allNotes, topicUpdates))
          );
        }
      } else {
        await ctx.step('sendReply', () => sendReply(openId, { text: '好的，跳过归档。' }));
        setLastOutbound();
      }

      ctx.done({ action: 'user_reply.series_confirm', message: `confirm=${confirm} series=${pending.askSeries}` });
      return true;
    }

    // ── 标签确认
    const tag = reply.trim().replace(/^[A-Z]\.\s*/, '');
    pendingStore.delete(openId);
    ctx.step('savePreference', () => appendPreference(pending.content.slice(0, 20), tag));

    const result = await ctx.step('callClaudeForced', () =>
      callClaudeAI(pending.content, [], pending.imageBase64, tag)
    );
    await ctx.step('updateNoteAI', () => updateNoteAI(pending.recordId, result.summary, [tag]));
    await ctx.step('sendReply', () => sendReply(openId, { tags: [tag], summary: result.summary }));
    setLastOutbound();

    ctx.done({ action: 'user_reply.tag_confirm', message: `tag=${tag} summary="${result.summary.slice(0, 30)}"` });
    return true;

  } catch (err) {
    ctx.fail(err, { action: 'user_reply.error' });
    return false;
  }
}

// ── 判断是否为标签回复 ────────────────────────────────────────────────────────

export function isTagReply(text: string): boolean {
  return text.length < 30 && !text.match(/\s{5,}/);
}
