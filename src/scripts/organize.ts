import 'dotenv/config';
import { organizeAllSeries } from '../services/doc-organizer.js';

async function main() {
  console.log('开始整理所有专题文档...\n');
  await organizeAllSeries();
}

main().catch(console.error);
