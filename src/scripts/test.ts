/**
 * 本地测试脚本：直接触发完整处理链路，不依赖飞书
 * 用法: npx tsx src/scripts/test.ts
 */
import 'dotenv/config';
import { log } from '../services/logger.js';
import { createNoteRecord } from '../services/bitable.js';
import { getNotesByDate } from '../services/doc.js';
import { processWithAI } from '../handlers/ai.js';

const TEST_CONTENT = process.argv[2] || 'Claude Code 是 Anthropic 推出的 AI 编程工具，支持直接在终端里调用 Claude 模型完成代码修改、bug 修复等任务。';
const TEST_OPENID = 'test_openid_001';

async function main() {
  log({ level: 'info', action: 'test_start', senderId: TEST_OPENID, message: `测试内容: ${TEST_CONTENT.slice(0, 50)}…` });

  const now = new Date();
  const diaryDate = now.toISOString().split('T')[0];

  // 1. 写入多维表格
  const recordId = await createNoteRecord({
    content: TEST_CONTENT,
    created_at: now.toISOString(),
    diary_date: diaryDate,
  });
  log({ level: 'info', action: 'test_record', recordId, message: `笔记写入成功 record_id=${recordId}` });

  // 2. 取当天笔记上下文
  const todayNotes = await getNotesByDate(diaryDate) as Array<{ time: string; content: string; tags: string[] }>;
  log({ level: 'info', action: 'test_context', message: `当日已有笔记: ${todayNotes.length} 条` });

  log({ level: 'info', action: 'test_ai_start', recordId, message: '开始 AI 处理' });
  await processWithAI(recordId, TEST_CONTENT, TEST_OPENID, todayNotes).catch((e: any) => {
    if (String(e).includes('400') || String(e).includes('receive_id')) {
      log({ level: 'warn', action: 'test_skip', message: `飞书回复跳过（测试 fake openId）` });
    } else {
      log({ level: 'error', action: 'test_ai_error', message: String(e) });
    }
  });

  log({ level: 'info', action: 'test_done', message: '测试完成，查看 http://127.0.0.1:18790' });
}

main().catch((err) => {
  log({ level: 'error', action: 'test_error', message: String(err) });
  process.exit(1);
});
