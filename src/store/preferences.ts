import { readFileSync, appendFileSync, existsSync } from 'fs';
import { join } from 'path';

const PREF_FILE = join(process.cwd(), 'data', 'user-preferences.md');

export function getPreferences(): string {
  if (!existsSync(PREF_FILE)) return '';
  return readFileSync(PREF_FILE, 'utf-8');
}

export function appendPreference(keyword: string, preferredTag: string) {
  const line = `- "${keyword}" → ${preferredTag}\n`;
  appendFileSync(PREF_FILE, line, 'utf-8');
}
