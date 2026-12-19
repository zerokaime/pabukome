// どの道具からも使う、小さな部品
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const at = (p) => join(ROOT, p);
export const readJson = (p) => JSON.parse(readFileSync(at(p), 'utf8'));
export const readJsonIf = (p, fallback) => (existsSync(at(p)) ? readJson(p) : fallback);

export const loadCases = () =>
  readdirSync(at('data/cases'))
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => ({ file: f, ...readJson(`data/cases/${f}`) }));

// 全角と半角、空白や改行のちがいをなくして比べるための形にする
export const squash = (s) => s.normalize('NFKC').replace(/\s+/g, '');

// 日本時間の「今日」を 2026-12-16 の形で返す
export const todayJst = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);

const WEEK = ['日', '月', '火', '水', '木', '金', '土'];
export const jaDate = (iso, withYear = true) => {
  const [y, m, d] = iso.split('-').map(Number);
  const w = WEEK[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${withYear ? `${y}年` : ''}${m}月${d}日（${w}）`;
};
