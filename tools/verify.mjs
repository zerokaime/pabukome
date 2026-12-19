// 要約の確認: 要約の中の数字や言葉が、書いてあるページに本当にあるかを、原文で確かめる。
// 使い方: node tools/verify.mjs 案件のid 原文のPDFの場所
// 原文がWordのときは、目次のページ番号に合わせて、ページごとに改ページ文字（\f）で区切った .txt を作って渡す。
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { calcOk, loadCases, NOTE, NOTE_FROM, noteOk, squash } from './lib.mjs';

const [id, pdf] = process.argv.slice(2);
const c = loadCases().find((x) => x.id === id);
if (!c?.summary || !pdf || !existsSync(pdf)) {
  console.error('使い方: node tools/verify.mjs 案件のid 原文のPDFの場所');
  process.exit(2);
}
const exe = ['C:/Program Files/Git/mingw64/bin/pdftotext.exe'].find(existsSync) ?? 'pdftotext';
// 表の読み方で結果が変わることがあるので、3通りで文字を取り出し、どれかに有ればよいとする
const read = (mode) => /\.txt$/.test(pdf) ? readFileSync(pdf, 'utf8').split('\f') : execFileSync(exe, [mode, '-enc', 'UTF-8', pdf, '-'], { encoding: 'utf8', maxBuffer: 1 << 28 }).split('\f');
const raw = read('-raw');
const pagesBy = [read('-table'), read('-layout'), raw].map((pages) => pages.map(squash));

const { offset } = c.summary.source;
const { topics } = c.summary;
const facts = [...c.summary.what, ...c.summary.change, ...topics.flatMap((t) => [...t.facts, ...(t.you?.p ? [t.you] : [])])];
let bad = 0, n = 0;
// 原文の数から計算した数（「1人あたり」、何倍か、合計など）。式が合うか。新しい要約は、答えの数のすぐあとに注記があるか
const noteNeeded = (c.summary.made ?? '') >= NOTE_FROM;
const calcItems = [...c.summary.what.map((f) => ['what', f]), ...c.summary.change.map((f) => ['change', f]), ...topics.flatMap((t) => [...t.facts.map((f) => [t.id, f]), ...(t.you ? [[`${t.id} の you`, t.you]] : [])])];
for (const [w, f] of calcItems) for (const x of f.calc ?? []) {
  n++;
  if (!calcOk(x)) { bad++; console.log(`× 計算が合わない、または形がちがう（${w}）: ${x}`); }
  else if (noteNeeded && !noteOk(f.t, x)) { bad++; console.log(`× 計算した数のすぐあとに「${NOTE}」がない（${w}）: ${x}`); }
}
// 「暮らしで言うと」に数字があるのに、原文のページも計算もないもの
for (const t of topics) if (/[0-9０-９]/.test(t.you?.t ?? '') && !t.you.calc && !t.you.p) { bad++; console.log(`× ${t.id} の you に、数字の出どころ（p と q、または calc）がない`); }
for (const f of facts) {
  const problems = [];
  for (const q of f.q ?? []) {
    n++;
    if (!pagesBy.some((pages) => pages[f.p + offset - 1]?.includes(squash(q)))) problems.push(`ない: ${q}`);
  }
  for (const w of f.none ?? []) {
    n++;
    for (let p = f.range[0]; p <= f.range[1]; p++)
      if (pagesBy.some((pages) => pages[p + offset - 1]?.includes(w))) problems.push(`「${w}」が ${p} ページにある`);
  }
  if (!f.q?.length && !f.none?.length) problems.push('確かめる言葉(q)がない');
  if (problems.length) { bad++; console.log(`× ${f.p}ページ ${f.t}\n   ${problems.join('\n   ')}`); }
}
// 表の下の注記（「令和8年度は5月だけの実績」など）は落としやすい。機械では良し悪しを決められないので、ならべて見せる
const notes = new Map();
for (const p of [...new Set(facts.map((f) => f.p))].sort((a, b) => a - b)) {
  const lines = raw[p + offset - 1]?.split(/\r?\n/).map((l) => l.trim()) ?? [];
  lines.forEach((l, i) => { if (/^[※＊*注]/.test(l)) notes.set(`${p}ページ: ${l}${/[。）)績]$/.test(l) ? '' : ` ${lines[i + 1] ?? ''}`}`, p); });
}
if (notes.size) console.log(`引用したページにある注記です。要約に書きおとしていないか、読んで確かめてください。\n   ${[...notes.keys()].join('\n   ')}`);
console.log(`${c.name}: ${facts.length} 文、${n} か所を原文と照らし合わせました。合わないのは ${bad} 文です。`);
process.exitCode = bad ? 1 : 0;
