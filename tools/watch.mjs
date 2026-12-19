// 毎週の自動の仕組み 1: 見に行く先（data/sources.json）のページをぜんぶ取ってきて、前の週とくらべる。AIは使わない。
// 前の週の記録は data/watch-state.json。ページの文章は置かず、指紋（sha256 の頭）だけを置く（決まり7: 役所の文章を写さない）。
//   hash … ページぜんたいの指紋。keys … 障害や福祉の言葉がある行の、1行ずつの指紋
// 記録のないページ（初回など）は、ぜんぶ「変わった」とみなす。開けなかったページは、とばして、前の記録をそのまま残す。
// 使い方: node tools/watch.mjs          … くらべた結果を出すだけ（記録は書かない）
//         node tools/watch.mjs --save   … 記録も書く
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { at, readJson, readJsonIf, squash, todayJst } from './lib.mjs';
import { decodeText, EGOV_LIST, egovListLines, get, hash, isPdf, lineKey, PDFTOTEXT, toLines } from './web.mjs';

// この言葉のある行だけを、AIに見せる候補にする。障害福祉の計画と決まりの名前には、たいてい、どれかが入る
export const TARGET = /障|療育|発達|精神|難病|手話|意思疎通|自立支援|共生|医療的ケア|福祉/;
const STATE = 'data/watch-state.json';

// 国（level が「国」）には、e-Gov の意見募集案件の一覧（ページ送りもぜんぶ）を、いつも足す。
// RSS は新しい15件くらいしかなく、週に1回では取りこぼすため。data/sources.json に kind: "egov-list" のページがあれば、それを使う
const EGOV_PAGE = { url: EGOV_LIST, kind: 'egov-list', what: '意見募集案件の一覧（e-Gov。受付中のものをぜんぶ）' };
export const pagesOf = (source) => {
  const pages = source.pages ?? [];
  return source.level === '国' && !pages.some((p) => p.kind === 'egov-list') ? [...pages, EGOV_PAGE] : pages;
};

// ページを、行のならびにする（PDF、e-Gov の一覧、ふつうのページ、RSS）
export async function pageLines(page) {
  if (page.kind === 'egov-list') return egovListLines(page.url);
  const got = await get(page.url);
  return isPdf(got) ? pdfLines(got.bytes) : toLines(decodeText(got), got.url);
}

function pdfLines(bytes) {
  const dir = mkdtempSync(join(tmpdir(), 'pabukome-'));
  try {
    writeFileSync(join(dir, 'a.pdf'), bytes);
    return execFileSync(PDFTOTEXT, ['-raw', '-enc', 'UTF-8', join(dir, 'a.pdf'), '-'], { encoding: 'utf8', maxBuffer: 1 << 28 })
      .split(/[\n\f]/).map((l) => l.trim()).filter((l) => l.length > 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

// 新しい行のまわり（前後3行）も見せる。締め切りの日付が、となりの行にあることが多いので
export function excerpt(lines, idx, around = 3) {
  const keep = new Set();
  for (const i of idx) for (let j = Math.max(0, i - around); j <= Math.min(lines.length - 1, i + around); j++) keep.add(j);
  const out = [];
  let prev = -2;
  for (const j of [...keep].sort((a, b) => a - b)) {
    if (j !== prev + 1) out.push('…');
    out.push(lines[j]);
    prev = j;
  }
  return out;
}

export async function watch({ log = () => {}, today = todayJst() } = {}) {
  const sources = readJson('data/sources.json');
  const old = readJsonIf(STATE, { pages: {} });
  const pages = [];
  for (const source of sources) {
    for (const page of pagesOf(source)) {
      const prev = old.pages?.[page.url];
      try {
        const lines = await pageLines(page);
        const all = hash(lines.map(squash).join('\n'), 32);
        const keys = [...new Set(lines.filter((l) => TARGET.test(l)).map(lineKey))].sort();
        const known = new Set((prev?.keys ?? '').split(' ').filter(Boolean));
        const fresh = lines.map((l, i) => (TARGET.test(l) && !known.has(lineKey(l)) ? i : -1)).filter((i) => i >= 0);
        const status = !prev ? 'new' : prev.hash === all ? 'same' : 'changed';
        pages.push({ source, page, status, lines, fresh, state: { hash: all, keys: keys.join(' '), seen: today } });
        log(`${status === 'same' ? '　' : '○'} ${source.name} ${page.what ?? ''}${fresh.length ? `（新しい行 ${fresh.length}）` : ''}`);
      } catch (e) {
        pages.push({ source, page, status: 'failed', error: e.message });
        log(`× ${source.name} ${page.what ?? ''}: ${e.message}`);
      }
    }
  }
  return { pages, old, today };
}

// 記録を書く。done にあるページ（AIが読み終えたもの）と、変わらなかったページだけを、新しくする。
// 開けなかったページと、AIが読みそこねたページは、前の記録のまま（次の週に、もう一度見る）
// seen は、読んだが載せなかった案件のアドレスと、日付と理由（ページの文章は入れない）。次の週から、もう読まない
export function saveState({ pages, old, today }, done = new Set(), seen = {}) {
  const keep = new Set(pages.map((p) => p.page.url));
  const next = {};
  for (const [url, v] of Object.entries(old.pages ?? {})) if (keep.has(url)) next[url] = v;
  for (const p of pages) {
    if (p.status === 'failed') continue;
    if (p.status === 'same' || !p.fresh.length || done.has(p.page.url)) next[p.page.url] = p.state;
  }
  const out = {
    note: 'tools/watch.mjs が書く。ページの文章は置かず、指紋（sha256 の頭）だけを置く。hash はページぜんたい、keys は障害や福祉の言葉がある行の1行ずつ。seen は、読んだが載せなかった案件のアドレス（次の週から読まない。もう一度読ませたいときは、その行を消す）',
    updated: today,
    pages: next,
    seen: { ...(old.seen ?? {}), ...seen },
  };
  writeFileSync(at(STATE), `${JSON.stringify(out, null, 1)}\n`);
}

export function watchLines(w) {
  const failed = w.pages.filter((p) => p.status === 'failed');
  const changed = w.pages.filter((p) => p.status === 'changed' || p.status === 'new');
  const fresh = w.pages.filter((p) => p.fresh?.length);
  return {
    head: `見たページ ${w.pages.length}、変わったページ ${changed.length}（初めて見たページをふくむ）、新しい行があってAIに渡すページ ${fresh.length}、開けずにとばしたページ ${failed.length}`,
    failed: failed.map((p) => `${p.source.name}「${p.page.what ?? ''}」 ${p.page.url} （${p.error}）`),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const w = await watch({ log: console.log });
  const s = watchLines(w);
  console.log(`\n${s.head}`);
  if (s.failed.length) console.log(`とばしたページ:\n- ${s.failed.join('\n- ')}`);
  if (process.argv.includes('--save')) { saveState(w, new Set(w.pages.map((p) => p.page.url))); console.log(`${STATE} を書いた`); }
}
