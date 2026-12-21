// 週1回の確認: 公式ページを見に行き、data に書いたことが、いまもそのまま載っているかを確かめる。
//   締め切り … 違っていたら、その案件のページに「公式ページで確かめてください」と出る
//   出し方や資料のリンク、メール、電話、郵便番号 … 見つからないものを、運営者に知らせる
// 使い方: node tools/check.mjs
// 結果は data/check-log.json に残り、サイトの「最終チェック日」になる。
import { writeFileSync } from 'node:fs';
import { at, endAgrees, loadCases, squash, todayJst } from './lib.mjs';

const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n) => entities[n.toLowerCase()] ?? m);
const toText = (html) => decode(html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, '').replace(/<[^>]+>/g, ''));

async function getHtml(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; weekly-deadline-check)' }, signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = await res.arrayBuffer();
  const head = new TextDecoder('latin1').decode(buf.slice(0, 2048));
  const charset = (res.headers.get('content-type') + head).match(/charset=["']?([\w-]+)/i)?.[1] ?? 'utf-8';
  return new TextDecoder(charset).decode(buf);
}

// 前回の意見の数（prev）の出典が、消えたり、変わったりしていないかを見る。PDFは、開けるかだけを見る
async function prevTrouble(p) {
  try {
    if (/\.pdf($|[?#])/i.test(p.url)) {
      const res = await fetch(p.url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; weekly-deadline-check)' }, signal: AbortSignal.timeout(30000) });
      return res.ok ? [] : [`前回の数の出典（HTTP ${res.status}）`];
    }
    const text = squash(toText(await getHtml(p.url)));
    const missing = (p.quote ?? []).filter((q) => !text.includes(squash(q)));
    return missing.length ? [`前回の数の表記（${missing.join(' / ')}）`] : [];
  } catch (e) {
    return [`前回の数の出典（開けない: ${e.cause?.code ?? e.message}）`];
  }
}

// アドレスの書き方のちがい（%E3.. と日本語、http と https、#以下、閲覧を数える utm_ の印）をそろえる
const sameUrl = (u, base) => {
  try {
    const x = new URL(u, base);
    for (const k of [...x.searchParams.keys()]) if (k.startsWith('utm_')) x.searchParams.delete(k);
    return decodeURIComponent(x.host + x.pathname + x.search).normalize('NFC');
  } catch { return u; }
};
// 番号は、数字だけにして比べる
const digits = (s) => squash(s).replace(/[-‐‑‒–—―ー−()（）]/g, '');

function missingParts(c, html, text) {
  const links = new Set([...html.matchAll(/href\s*=\s*["']([^"']+)["']/gi)].map((m) => sameUrl(decode(m[1]), c.page)));
  const said = [...(c.ways ?? []).map((w) => w.text), c.endNote ?? '', c.office].join(' ');
  const plain = digits(text);
  return [
    ...[...(c.ways ?? []), ...(c.docs ?? [])].filter((x) => x.url?.startsWith('https:') && !links.has(sameUrl(x.url))).map((x) => `リンク「${x.text}」`),
    // 国（e-Gov）の案件は、メールと郵便のあて先が、ページではなく、意見公募要領のPDFにある。ここでは見られないので、とばす
    ...(c.level === '国' ? [] : [
      ...(said.match(/[\w.+-]+@[\w.-]+\w/g) ?? []).filter((m) => !text.includes(m) && !html.includes(m)),
      ...(said.match(/〒?\d{2,5}-\d{1,4}(-\d{3,4})?/g) ?? []).filter((n) => !plain.includes(digits(n).replace('〒', ''))),
    ]),
  ];
}

const today = todayJst();
const results = {};
let bad = 0, see = 0;
for (const c of loadCases()) {
  if (c.end && c.end < today) continue; // 終わった案件は見に行かない
  if (c.hidden) continue; // 一覧から外した案件も見に行かない
  let note = '', look = [];
  try {
    const html = await getHtml(c.page);
    const text = squash(toText(html));
    const missing = c.quote.filter((q) => !text.includes(squash(q)));
    if (missing.length) note = `見つからない表記: ${missing.join(' / ')}`;
    look = missingParts(c, html, text);
    // 表記はページにあっても、data の締め切りの日とちがうことがある（西暦に直すときのまちがい）
    const agrees = c.end ? endAgrees(c.end, c.quote) : 'ok';
    if (!note && agrees === 'bad') note = `締め切りの日（${c.end}）が、公式ページの表記と合わない: ${c.quote.join(' / ')}`;
    if (agrees === 'unread') look.push('締め切りの日付（表記から、日付を読みとれない）');
    // メールのボタンの宛先と、表示する文字
    for (const w of c.ways ?? []) if (/^mailto:/.test(w.url ?? '') && !squash(w.text).toLowerCase().includes(w.url.slice(7).split('?')[0].toLowerCase())) look.push(`メールの宛先（${w.url.slice(7)}）と、表示する文字（${w.text}）がちがう`);
  } catch (e) {
    note = `開けない: ${e.cause?.code ?? e.message}`;
  }
  if (c.prev) look.push(...await prevTrouble(c.prev));
  results[c.id] = { ok: !note, ...(note && { note }), ...(look.length && { look }) };
  if (note) bad++;
  if (look.length) see++;
  console.log(`${note ? '× ' : '○ '}${(c.city || c.pref || c.level).padEnd(6, '　')}${c.end ?? '予告　　　'}  ${note}${look.length ? `  公式ページに見つからない: ${look.join('、')}` : ''}`);
}
writeFileSync(at('data/check-log.json'), JSON.stringify({ date: today, results }, null, 2) + '\n');
console.log(`\n${today} に ${Object.keys(results).length}件を確かめました。締め切りを直すものは ${bad}件、出し方や資料を見なおすものは ${see}件です。`);
process.exitCode = bad ? 1 : 0;
