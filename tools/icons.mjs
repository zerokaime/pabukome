// リンクを貼ったときのカード画像（og.png、1200×630）と、スマホのホーム画面用の画像（apple-touch-icon.png、180×180）を作る。
// 絵は、タブに出るアイコン（tools/page/icon.svg）を、そのまま大きくしたもの。デザインを変えるときは、icon.svg を直してから、これを動かす。
// 使い方: node tools/icons.mjs（このパソコンの Chrome か Edge を、見えない画面で使う。外へは通信しない。毎週の自動では動かさない）
// できた画像は tools/page に置く。build.mjs が docs に写す。
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { at, readJson } from './lib.mjs';

const exe = [process.env.PROMO_BROWSER, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find((p) => p && existsSync(p));
if (!exe) throw new Error('Chrome か Edge が見つかりません。PROMO_BROWSER に、ブラウザの場所を書いてください。');
const site = readJson('data/site.json');
const svg = readFileSync(at('tools/page/icon.svg'), 'utf8');
const inner = svg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
const shapes = inner.replace(/<rect[^>]*\/>/, ''); // 吹き出しと線だけ（四角の地は、背景の色で描く）
const GREEN = svg.match(/<rect[^>]*fill="(#[0-9a-f]{6})"/i)[1];

const work = mkdtempSync(join(tmpdir(), 'pabukome-icons-'));
function shot(name, width, height, body) {
  const html = join(work, `${name}.html`);
  writeFileSync(html, `<!doctype html><html lang="ja"><head><meta charset="utf-8"><style>
html, body { margin: 0; width: ${width}px; height: ${height}px; overflow: hidden; background: ${GREEN}; }
body { display: flex; align-items: center; justify-content: center; font-family: 'BIZ UDPGothic', 'Yu Gothic UI', 'Meiryo', sans-serif; color: #fff; }
</style></head><body>${body}</body></html>`);
  const out = at(`tools/page/${name}.png`);
  execFileSync(exe, ['--headless=new', `--user-data-dir=${join(work, 'profile')}`, '--no-first-run', '--disable-extensions', '--disable-background-networking',
    '--hide-scrollbars', `--window-size=${width},${height}`, '--force-device-scale-factor=1', `--screenshot=${out}`, `file:///${html.replace(/\\/g, '/')}`], { stdio: 'ignore' });
  console.log(`作りました: tools/page/${name}.png（${width}×${height}）`);
}

// カード画像。吹き出しを左に大きく、名前を右に
shot('og', 1200, 630, `<div style="display:flex;align-items:center;gap:56px">
<svg xmlns="http://www.w3.org/2000/svg" viewBox="5 6 22 21" width="400" height="382">${shapes}</svg>
<div style="font-size:92px;font-weight:700;line-height:1.25;letter-spacing:0.02em">${site.name.replace('！', '！<br>')}</div></div>`);

// ホーム画面用。スマホが角を丸めるので、四角は角を丸めずに、地いっぱいに塗る
shot('apple-touch-icon', 180, 180, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="180" height="180">${shapes}</svg>`);

try { rmSync(work, { recursive: true, force: true }); } catch { /* ブラウザが閉じきる前なら残る。一時フォルダなので害はない */ }
