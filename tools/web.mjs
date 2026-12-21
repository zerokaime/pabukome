// 役所のページを取りに行く部品。毎週の自動の仕組み（watch.mjs、intake.mjs、summarize.mjs）が使う。
// 同じホストへは1秒に1回まで。待ちすぎたら、あきらめる。名乗る名前（User-Agent）に、個人のことは入れない。
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { squash } from './lib.mjs';

// PDFから文字を取り出すプログラム。このパソコンでは Git についてくるもの（Xpdf）、GitHub Actions では poppler-utils。
// 名前は同じでも、別のプログラム。-table（表の読み方）は Xpdf にだけあり、poppler に渡すと、使い方を出して止まる（12月21日に気づいた）
export const PDFTOTEXT = ['C:/Program Files/Git/mingw64/bin/pdftotext.exe'].find(existsSync) ?? 'pdftotext';
let modes;
// 使える読み方。表の読み方で結果が変わるので、3通りで取り出して、どれかに有ればよいとする。最後は、いつも -raw
export function pdfModes() {
  if (!modes) {
    const r = spawnSync(PDFTOTEXT, ['-h'], { encoding: 'utf8' });
    if (r.error) throw new Error(`PDFの道具（pdftotext）が動かない: ${r.error.message}`);
    modes = [/^\s*-table\b/m.test(`${r.stdout}${r.stderr}`) ? '-table' : '', '-layout', '-raw'];
  }
  return modes;
}
// ページごとの文字
export const pdfPages = (pdf, mode) => execFileSync(PDFTOTEXT, [...(mode ? [mode] : []), '-enc', 'UTF-8', pdf, '-'], { encoding: 'utf8', maxBuffer: 1 << 29 }).split('\f');

export const UA = 'Mozilla/5.0 (compatible; pabukome-weekly)';
const GAP = 1000;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ホストごとに、順番に1秒ずつあけて取りに行く
const lastAt = new Map();
const queue = new Map();
function turn(host) {
  const p = (queue.get(host) ?? Promise.resolve()).then(async () => {
    const d = (lastAt.get(host) ?? 0) + GAP - Date.now();
    if (d > 0) await wait(d);
    lastAt.set(host, Date.now());
  });
  queue.set(host, p.catch(() => {}));
  return p;
}

// 取ってくる。ok でなければ、理由の入ったエラーを投げる。ネットワークの失敗と 5xx は、1回だけやり直す
export async function get(url, { timeout = 30000, maxBytes = 80 * 1024 * 1024 } = {}) {
  let lastError;
  for (let i = 0; i < 2; i++) {
    if (i) await wait(5000);
    await turn(new URL(url).host);
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'ja' }, redirect: 'follow', signal: AbortSignal.timeout(timeout) });
      if (!res.ok) {
        lastError = new Error(`HTTP ${res.status}`);
        if (res.status >= 500) continue;
        throw lastError;
      }
      const bytes = Buffer.from(await res.arrayBuffer());
      if (bytes.length > maxBytes) throw new Error(`大きすぎる（${Math.round(bytes.length / 1e6)}MB）`);
      return { url: res.url || url, type: res.headers.get('content-type') ?? '', bytes };
    } catch (e) {
      lastError = e.cause?.code ? new Error(e.cause.code) : e;
      if (/^HTTP 4/.test(lastError.message) || /大きすぎる/.test(lastError.message)) throw lastError;
    }
  }
  throw lastError;
}

export const isPdf = (got) => got.bytes.subarray(0, 5).toString('latin1') === '%PDF-';

// 文字コードを読んで、文字にする（check.mjs と同じ読み方）
export function decodeText(got) {
  const head = new TextDecoder('latin1').decode(got.bytes.subarray(0, 2048));
  const charset = (got.type + head).match(/charset=["']?([\w-]+)/i)?.[1] ?? (head.match(/<\?xml[^>]*encoding=["']([\w-]+)/i)?.[1]) ?? 'utf-8';
  try { return new TextDecoder(charset).decode(got.bytes); } catch { return new TextDecoder('utf-8').decode(got.bytes); }
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', yen: '¥', copy: '©', hellip: '…', mdash: '—', ndash: '–', rarr: '→', larr: '←', times: '×', middot: '・', laquo: '«', raquo: '»' };
export const decode = (s) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m);

// check.mjs が締め切りの表記をさがすときと、まったく同じ形にした文字。quote は、この中にあれば、check.mjs でも見つかる
const CHECK_ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const checkDecode = (s) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n) => CHECK_ENT[n.toLowerCase()] ?? m);
export const checkText = (html) => squash(checkDecode(html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, '').replace(/<[^>]+>/g, '')));

// check.mjs と同じ、アドレスのそろえ方
export const sameUrl = (u, base) => {
  try {
    const x = new URL(u, base);
    for (const k of [...x.searchParams.keys()]) if (k.startsWith('utm_')) x.searchParams.delete(k);
    return decodeURIComponent(x.host + x.pathname + x.search).normalize('NFC');
  } catch { return u; }
};
export const hrefsOf = (html, base) => new Set([...html.matchAll(/href\s*=\s*["']([^"']+)["']/gi)].map((m) => sameUrl(checkDecode(m[1]), base)));

// Cloudflare がかくしたメールアドレス（/cdn-cgi/l/email-protection#… や data-cfemail）を、元にもどす。かくし方は、取りに行くたびに変わるので、もどさないと、毎週「変わった」になる
const cfDecode = (hex) => { const k = parseInt(hex.slice(0, 2), 16); let out = ''; for (let i = 2; i < hex.length; i += 2) out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ k); return out; };
const absUrl = (u, base) => {
  const v = decode(u).trim();
  const cf = v.match(/\/cdn-cgi\/l\/email-protection#([0-9a-f]+)/i);
  if (cf) return `mailto:${decode(cfDecode(cf[1]))}`;
  if (!v || v.startsWith('#') || /^javascript:/i.test(v)) return '';
  try { return new URL(v, base).href; } catch { return ''; }
};

const BLOCK = 'p|div|li|tr|h[1-6]|br|dt|dd|table|thead|tbody|ul|ol|dl|section|article|header|main|aside|form|blockquote|pre|hr|caption|figure|figcaption|title|item|entry';
// ページを、行のならびにする。リンクは「文字 <アドレス>」の形で、行の中に残す。
// RSS は、1件を1行にする。
export function toLines(text, base) {
  if (/<(rss|rdf:RDF|feed)[\s>]/i.test(text.slice(0, 3000))) {
    const tag = (s, t) => decode(s.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`, 'i'))?.[1]?.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1') ?? '');
    return [...text.matchAll(/<(item|entry)\b[\s\S]*?<\/\1>/gi)].map(([it]) => {
      const link = tag(it, 'link').trim() || it.match(/<link[^>]*href=["']([^"']+)/i)?.[1] || '';
      const desc = decode(tag(it, 'description') || tag(it, 'summary')).replace(/<br\s*\/?>/gi, ' / ').replace(/<[^>]+>/g, ' ');
      return [tag(it, 'title'), desc, tag(it, 'dc:date') || tag(it, 'pubDate'), tag(it, 'category') || tag(it, 'dc:subject')]
        .map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' | ') + (link ? ` <${absUrl(link, base)}>` : '');
    });
  }
  const links = [];
  let s = text
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template|nav|footer|select)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<(span|a)\b[^>]*\bdata-cfemail="([0-9a-f]+)"[^>]*>[\s\S]*?<\/\1\s*>/gi, (m, t, hex) => decode(cfDecode(hex)))
    .replace(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi, (m, attrs, inner) => {
      const h = attrs.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
      const u = h ? absUrl(h[1] ?? h[2] ?? h[3], base) : '';
      if (!u) return inner;
      links.push(u);
      return `${inner}\u0001${links.length - 1}\u0002`;
    })
    .replace(new RegExp(`<\\/?(?:${BLOCK})\\b[^>]*>`, 'gi'), '\n')
    .replace(/<\/?t[dh]\b[^>]*>/gi, ' | ')
    .replace(/<[^>]+>/g, ' ');
  s = decode(s);
  return s
    .split('\n')
    .map((l) => l.replace(/\u0001(\d+)\u0002/g, (_, i) => ` <${links[i]}>`).replace(/[ \t　\r\f\v]+/g, ' ').replace(/^[ |]+|[ |]+$/g, '').replace(/( \| )+/g, ' | '))
    .filter((l) => l.length > 1);
}

// e-Gov の「案件一覧」の「意見募集案件」のタブ（https://public-comment.e-gov.go.jp/pcm/list）。
// RSS には、新しい15件くらい（2〜3日分）しかないので、こちらで、受付中のものをぜんぶ見る。
// 1ページ100件。締め切りの遅い順（sortItem=2、sortButton=1）にならべて、受付が終わったもの（受付締切）が出てきたページで止める。
// 締め切りが同じ案件は多く、ページの境目で、ならびがずれることがありうるので、公示日の新しい順（sortItem=0）の1ページ目（新しい100件）も見る。
// 項目の名前は、一覧のページの検索の form（name="form1"）にあるもの。ページ送りは Page。2026-12-19 に、GET で同じ結果になることを確かめた。
// 1件を1行にする。カテゴリーが2つある案件は、2回出てくるので、1行にまとめる。
// 「募集中」「締切間近」の札と「NEW」は、日がたつと変わるので、行に入れない（入れると、毎週「新しい行」になる）
export const EGOV_LIST = 'https://public-comment.e-gov.go.jp/pcm/list?CLASSNAME=PCMMSTLIST&Mode=0&dspcnt=100';
export async function egovListLines(url = EGOV_LIST, { maxPages = 10 } = {}) {
  const found = new Map();
  const text = (s) => decode((s ?? '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
  const read = async (sort, n) => {
    const html = decodeText(await get(`${url}&sortItem=${sort}&sortButton=1&Page=${n}`));
    const echo = (k) => html.match(new RegExp(`name="${k}"[^>]*\\bvalue="(\\d+)"`))?.[1];
    // たのんだページと並び順で返ってきたかを見る。ちがえば、形が変わったので、開けなかったページとして知らせる
    if (echo('Page') !== String(n) || echo('sortItem') !== String(sort) || echo('sortButton') !== '1') throw new Error(`e-Gov の一覧の形が変わった（Page=${echo('Page')} sortItem=${echo('sortItem')}）`);
    const items = html.split(/<li class="egovui-flex-column">/).slice(1);
    if (!items.length && n === 1) throw new Error('e-Gov の一覧に、案件が1件もない（形が変わったかもしれない）');
    let ended = !items.length;
    for (const it of items) {
      const id = it.match(/PCMMSTDETAIL&(?:amp;)?id=(\d+)/)?.[1];
      const title = text(it.match(/<h2\b[^>]*>([\s\S]*?)<\/h2>/)?.[1]);
      const status = text(it.match(/egovui-comment-status[^>]*>([^<]*)/)?.[1]);
      if (!id || !title || !status) throw new Error('e-Gov の一覧の形が変わった（案件番号か名前か札が読めない）');
      if (status === '受付締切') { ended = true; continue; }
      const field = (k) => text(it.match(new RegExp(`<span>${k}</span>([\\s\\S]*?)</div>`))?.[1]);
      const x = found.get(id) ?? { id, title, cats: new Set(), from: field('案の公示日'), end: field('受付締切日時'), who: new Set() };
      x.cats.add(text(it.match(/egovui-list-tags[\s\S]*?<span[^>]*>([^<]*)/)?.[1]));
      x.who.add(field('所管省庁'));
      found.set(id, x);
    }
    return { ended, last: Number(echo('totalPage') ?? 1) };
  };
  for (let n = 1; ; n++) {
    const r = await read(2, n);
    if (r.ended || n >= r.last) break;
    if (n >= maxPages) throw new Error(`e-Gov の一覧が ${maxPages} ページをこえた（受付中が多すぎる。形が変わったかもしれない）`);
  }
  await read(0, 1);
  const join = (s) => [...s].filter(Boolean).sort().join('、');
  return [...found.values()].sort((a, b) => a.id.localeCompare(b.id)).map((x) =>
    `${x.title} | ${join(x.cats)} | 案件番号 ${x.id} | 案の公示日 ${x.from} | 受付締切日時 ${x.end} | 所管省庁 ${join(x.who)} <https://public-comment.e-gov.go.jp/pcm/detail?CLASSNAME=PCMMSTDETAIL&id=${x.id}&Mode=0>`);
}

export const hash = (s, n = 64) => createHash('sha256').update(s).digest('hex').slice(0, n);
export const lineKey = (l) => hash(squash(l), 12);
