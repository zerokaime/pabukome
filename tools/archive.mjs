// 要約に使った原文を、手元の「アーカイブ」フォルダに控える。AIは使わない。
// 役所が資料を消しても、要約の元を見直せるようにするため。フォルダは GitHub に上げない（pack.mjs は集めない）。
//
// 使い方（作業場のフォルダで）:
//   node tools/archive.mjs                 … 要約のある案件を全部見て、控えのないものを公式のアドレスから取って置く
//   node tools/archive.mjs --dry           … 何を取るかを、ならべるだけ（何も書かない）
//   node tools/archive.mjs <id> <ファイル>… … 手元にあるファイル（要約に使った原文）を、決まった名前で写す
//
// 名前: 締め切り日_案件id.pdf。原文が2つ以上なら、終わりに _1、_2。Word やテキストは、その形のまま。
// 同じ名前（拡張子がちがうだけのものもふくむ）があれば、何もしない。上書きしない。
// フォルダがないときは、止まる（--mkdir をつけたときだけ作る）。
import { readFileSync, readdirSync, existsSync, mkdirSync, writeFileSync, copyFileSync, constants } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(root, 'アーカイブ');
const args = process.argv.slice(2);
const dry = args.includes('--dry');
const mk = args.includes('--mkdir');
const rest = args.filter((a) => !a.startsWith('--'));

const load = (id) => JSON.parse(readFileSync(join(root, 'data', 'cases', `${id}.json`), 'utf8'));

// 要約の元のファイルのアドレス。原文が分かれているとき（parts）は、その1つずつ。
const urlsOf = (c) => {
  const src = c.summary?.source;
  if (!src) return [];
  const parts = (src.parts || []).map((p) => p.url).filter(Boolean);
  return [...new Set(parts.length ? parts : [src.url].filter(Boolean))];
};

const baseName = (c, i, n) => `${c.end}_${c.id}${n > 1 ? `_${i + 1}` : ''}`;
const have = (base) => existsSync(DIR) && readdirSync(DIR).some((f) => f === base || f.startsWith(`${base}.`));

// 中身の初めの字から、ファイルの形を決める
const extOf = (buf, url, type = '') => {
  const head = buf.subarray(0, 5).toString('latin1');
  if (head.startsWith('%PDF')) return '.pdf';
  if (head.startsWith('PK')) return /\.xlsx/i.test(url) ? '.xlsx' : '.docx';
  if (/html/i.test(type) || /^\s*<(!doctype|html|\?xml)/i.test(buf.subarray(0, 200).toString('utf8'))) return '.html';
  const e = extname(new URL(url).pathname).toLowerCase();
  return /^\.(txt|doc|docx|pdf|csv|xls|xlsx)$/.test(e) ? e : '.txt';
};

const ready = () => {
  if (existsSync(DIR)) return true;
  if (dry) return true;
  if (!mk) { console.log(`「アーカイブ」のフォルダがありません（${DIR}）。作るなら --mkdir をつけてください。`); return false; }
  mkdirSync(DIR);
  return true;
};

const put = (name, buf) => writeFileSync(join(DIR, name), buf, { flag: 'wx' });

if (rest.length >= 2) {
  // 手元のファイルを写す
  const [id, ...files] = rest;
  const c = load(id);
  if (!c.end) { console.log(`${id}: 締め切りの日がないので、名前を作れません。`); process.exit(1); }
  if (!ready()) process.exit(1);
  files.forEach((f, i) => {
    const base = baseName(c, i, files.length);
    if (have(base)) { console.log(`ある（何もしない）: ${base}`); return; }
    const name = base + (extname(f).toLowerCase() || '.pdf');
    if (dry) { console.log(`写す予定: ${f} → ${name}`); return; }
    copyFileSync(f, join(DIR, name), constants.COPYFILE_EXCL);
    console.log(`写した: ${name}`);
  });
} else {
  const only = rest[0];
  const cases = readdirSync(join(root, 'data', 'cases')).filter((f) => f.endsWith('.json')).map((f) => load(f.replace(/\.json$/, '')))
    .filter((c) => !c.hidden && c.summary && c.end && (!only || c.id === only));
  if (!ready()) process.exit(1);
  let got = 0, kept = 0, failed = 0;
  for (const c of cases.sort((a, b) => (a.end < b.end ? -1 : 1))) {
    const urls = urlsOf(c);
    for (let i = 0; i < urls.length; i++) {
      const base = baseName(c, i, urls.length);
      if (have(base)) { kept++; continue; }
      if (dry) { console.log(`取る予定: ${base}  ← ${urls[i]}`); got++; continue; }
      try {
        const r = await fetch(urls[i], { headers: { 'user-agent': 'Mozilla/5.0 (pabukome archive)' }, redirect: 'follow', signal: AbortSignal.timeout(180000) });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const buf = Buffer.from(await r.arrayBuffer());
        const ext = extOf(buf, urls[i], r.headers.get('content-type') || '');
        if (ext === '.html') throw new Error('ファイルではなく、ページが返ってきた');
        put(base + ext, buf);
        console.log(`取った: ${base + ext}（${Math.round(buf.length / 1024)}KB）`);
        got++;
      } catch (e) {
        console.log(`× 取れない: ${base}  ← ${urls[i]}（${e.message}）`);
        failed++;
      }
    }
  }
  console.log(`要約のある案件 ${cases.length}件。${dry ? '取る予定' : '取った'} ${got}、もうある ${kept}、取れない ${failed}。`);
  if (!dry && !only) {
    // 「このサイト」のページに出す数。控えのない案件があれば、名前も書く
    const missing = cases.filter((c) => urlsOf(c).some((u, i, a) => !have(baseName(c, i, a.length))))
      .map((c) => ({ id: c.id, name: `${c.level === '国' ? '国' : c.city || c.pref}の「${c.short}」` }));
    const on = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
    writeFileSync(join(root, 'data', 'archive.json'), JSON.stringify({ note: 'tools/archive.mjs が書く。要約に使った原文の、手元の控えの数。ファイルそのものは上げない', on, cases: cases.length, missing }, null, 2) + '\n');
  }
  if (failed) process.exitCode = 1;
}
