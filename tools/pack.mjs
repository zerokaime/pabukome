// GitHub に上げるものだけを集める。ふつうは upload フォルダ。行き先を書くと、そこに集める（node tools/pack.mjs 行き先のフォルダ）
// 行き先は作り直すので、中のファイルは直さない。行き先にある .git（上げた記録）だけは、消さない
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, statSync, unlinkSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCases } from './lib.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const dest = process.argv[2];
const out = dest ? resolve(dest) : join(root, 'upload');
// .github は、毎週の自動の仕組み（GitHub Actions）。tools/rules（要約の書き方の決まり）は、tools の中なので、いっしょに入る
const items = ['docs', 'data', 'tools', '.github', 'README.md', 'LICENSE'];

// fs.cpSync と fs.rmSync は、Windows で日本語の入った場所だと、何も言わずに止まるので使わない
function remove(path) {
  if (!statSync(path).isDirectory()) return unlinkSync(path);
  for (const name of readdirSync(path)) remove(join(path, name));
  rmdirSync(path);
}

// 一覧から外した案件（hidden）は、ページも data のファイルも上げない。data にない案件のページも、上げない
// （外した案件のファイルは、手元には残す。決まり9）
const shownIds = loadCases().filter((c) => !c.hidden).map((c) => c.id);
const shown = new Set(shownIds.map((id) => `${id}.html`));
const shownData = new Set(shownIds.map((id) => `${id}.json`));
const casesDir = join(root, 'docs', 'cases');
const dataDir = join(root, 'data', 'cases');

function copy(from, to) {
  if (!statSync(from).isDirectory()) {
    if (from.startsWith(casesDir + sep) && !shown.has(from.slice(casesDir.length + 1))) return;
    if (from.startsWith(dataDir + sep) && !shownData.has(from.slice(dataDir.length + 1))) return;
    return copyFileSync(from, to);
  }
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(from)) copy(join(from, name), join(to, name));
}

// 行き先は、中を消して作り直す。まちがえて、関係のないフォルダを消さないように、次のどれかなら止まる
const same = (p) => resolve(p).toLowerCase();
const inside = (a, b) => same(a) === same(b) || same(a).startsWith(same(b).replace(/[\\/]+$/, '') + sep); // a が b と同じか、b の中にある
if (dest) {
  const here = existsSync(out) ? readdirSync(out) : [];
  const why = inside(root, out) ? 'この作業場そのものか、この作業場の入っているフォルダ'
    : inside(out, root) && same(out) !== same(join(root, 'upload')) ? 'この作業場の中のフォルダ'
    : here.length && !here.includes('.git') ? '中身があるのに .git がないフォルダ'
    : here.some((n) => n !== '.git') && !existsSync(join(out, 'tools', 'pack.mjs')) ? '中に、このサイトのファイル（tools/pack.mjs）がないフォルダ'
    : '';
  if (why) { console.error(`行き先（${out}）が、${why}なので、やめた。まちがったフォルダかもしれない`); process.exit(1); }
}
function clear() { for (const name of readdirSync(out)) if (name !== '.git') remove(join(out, name)); }
if (existsSync(out)) clear(); else mkdirSync(out, { recursive: true });
for (const item of items) copy(join(root, item), join(out, item));

const files = readdirSync(out, { recursive: true }).filter((f) => f.split(sep)[0] !== '.git').map((f) => join(out, f)).filter((f) => statSync(f).isFile());
const secret = /[\w.+-]+@gmail\.com|[A-Z]:[\\/]+Users[\\/]/i;
// 公開しない人の名前（手伝ってくれた人など）。private/names.txt に1行に1つ。このファイルは上げない（items に入れていない）
const names = existsSync(join(root, 'private', 'names.txt')) ? readFileSync(join(root, 'private', 'names.txt'), 'utf8').split(/\r?\n/).map((x) => x.trim()).filter((x) => x && !x.startsWith('#')) : [];
const found = files.filter((f) => { const t = readFileSync(f, 'utf8'); return secret.test(t) || names.some((n) => t.includes(n)); });
if (found.length) {
  clear();
  console.error(`個人の情報らしいものがあるので、作るのをやめた:\n${found.join('\n')}`);
  process.exit(1);
}
console.log(`${dest ? '行き先のフォルダ' : 'upload フォルダ'}を作った。ファイル ${files.length}個`);
// GitHub の画面から一度に上げられるのは100個まで（git で上げるときは、関係ない）
if (!dest && files.length > 100) console.log('100個をこえたので、分けて上げる');
