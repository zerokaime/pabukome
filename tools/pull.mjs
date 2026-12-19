// GitHub の中身（正本）を、この作業場（写し）に取りこむ。毎週の自動の仕組みが GitHub で案件や要約を足したあと、
// git pull をした公開用のフォルダから、ここへ写す。
// 使い方: node tools/pull.mjs 公開用のフォルダ          … 写すファイルの一覧を出すだけ（何も書かない）
//         node tools/pull.mjs 公開用のフォルダ --yes    … 写す
// 消さない。新しいファイルと、中身がちがうファイルだけを写す。
// CLAUDE.md、kenshu.md と、この作業場で一覧から外した案件（hidden。GitHub には置かない）のファイルには、さわらない。
// fs.cpSync は、Windows で日本語の入った場所だと、何も言わずに止まるので使わない（pack.mjs と同じ）
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { ROOT } from './lib.mjs';

const [from, flag] = process.argv.slice(2);
if (!from || !existsSync(join(resolve(from), '.git'))) {
  console.error('使い方: node tools/pull.mjs 公開用のフォルダ [--yes]（git pull をした、.git のあるフォルダ）');
  process.exit(2);
}
const src = resolve(from);
const items = ['docs', 'data', 'tools', '.github', 'README.md', 'LICENSE'];
const never = new Set(['CLAUDE.md', 'kenshu.md']);

// この作業場で外した案件（hidden）のファイル。GitHub に同じ名前があっても、上書きしない
const hiddenHere = new Set();
const casesHere = join(ROOT, 'data', 'cases');
if (existsSync(casesHere)) {
  for (const f of readdirSync(casesHere).filter((x) => x.endsWith('.json'))) {
    try { if (JSON.parse(readFileSync(join(casesHere, f), 'utf8')).hidden) hiddenHere.add(join('data', 'cases', f)); } catch {}
  }
}

const files = [];
const walk = (p) => {
  if (!existsSync(p)) return;
  if (statSync(p).isDirectory()) { for (const n of readdirSync(p)) walk(join(p, n)); return; }
  files.push(relative(src, p));
};
for (const item of items) walk(join(src, item));

const added = [], changed = [], kept = [];
for (const f of files) {
  if (never.has(f.split(sep).at(-1)) || f.split(sep)[0] === '.git') continue;
  const here = join(ROOT, f);
  if (hiddenHere.has(f)) { kept.push(f); continue; }
  if (!existsSync(here)) added.push(f);
  else if (!readFileSync(here).equals(readFileSync(join(src, f)))) changed.push(f);
}

const list = (title, xs) => xs.length && console.log(`${title}（${xs.length}）:\n  ${xs.join('\n  ')}`);
list('上書きするファイル', changed);
list('新しいファイル', added);
list('一覧から外した案件なので、さわらないファイル', kept);
if (!changed.length && !added.length) { console.log('写すものはありません。'); process.exit(0); }
if (flag !== '--yes') { console.log('\n写すときは、最後に --yes をつけて、もう一度動かしてください。'); process.exit(0); }
for (const f of [...changed, ...added]) {
  mkdirSync(dirname(join(ROOT, f)), { recursive: true });
  copyFileSync(join(src, f), join(ROOT, f));
}
console.log(`\n${changed.length + added.length}個を写しました。消したファイルはありません。`);
