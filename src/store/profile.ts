import { readFileSync, writeFileSync, existsSync } from 'fs';
import { join } from 'path';

const PROFILE_FILE = join(process.cwd(), 'data', 'user-profile.md');

/**
 * 读取用户背景信息。
 * 文件由用户自行编辑（data/user-profile.md），或通过飞书发送「记住：xxx」更新。
 */
export function getProfile(): string {
  if (!existsSync(PROFILE_FILE)) return '';
  return readFileSync(PROFILE_FILE, 'utf-8').trim();
}

/**
 * 覆盖写入用户背景信息。
 */
export function setProfile(text: string): void {
  writeFileSync(PROFILE_FILE, text.trim() + '\n', 'utf-8');
}
