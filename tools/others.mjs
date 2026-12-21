// 「ほかのまちの募集」（要約のない、市区町村の意見募集）の一覧を作る。AIは使わない。
// 使い方: node tools/others.mjs <候補のファイル>
// 候補のファイルは、AI（運営者が使う Gemini や ChatGPT）が全国をさがした表から作る。
//   1件は { "pref": "千葉県", "city": "流山市", "ends": ["2026-12-21"], "urls": ["https://..."], "plan": "表に書かれていた計画の名前" }
// まちの公式ページを1回ずつ取ってきて、まちの名前、「障害」の言葉、締め切りの日（月日）が、同じページにあるものだけを、data/others.json に書く。
// AIの表は、ほかのまちのページを出典にしていることがある（12月20日の試しで、米沢市の行に芦屋市のページ）。だから、表をそのまま載せない。
// 入れないもの: 都道府県、もう一覧にあるまち、hidden の案件のまち、締め切りが過ぎたもの、公式ページで確かめられないもの。
// 締め切りが過ぎた行は、ページで、見る人の端末の日付でかくれる（others.js）。作り直さなくても、まちがった案内にはならない。
import { readFileSync, writeFileSync } from 'node:fs';
import { at, loadCases, squash, todayJst } from './lib.mjs';
import { decode, decodeText, get, isPdf } from './web.mjs';

const file = process.argv[2];
if (!file) { console.error('使い方: node tools/others.mjs <候補のファイル>'); process.exit(1); }
const cands = JSON.parse(readFileSync(file, 'utf8'));
const today = todayJst();

// まちの名前の「市」「町」「村」「区」をのけた形で、くらべる（表によって「河内長野」「河内長野市」と書き方がちがう）
const base = (c) => { const s = String(c).replace(/[（(].*/, ''); return s.replace(/(市|町|村|区)$/, '') || s; };
const key = (pref, city) => `${pref}|${base(city)}`;
// もう一覧にあるまちと、運営者が一覧から外した（hidden）まちは、ここにも出さない
const skip = new Set(loadCases().filter((c) => c.city).map((c) => key(c.pref, c.city)));
// まちの公式ページでないもの（行政情報の会社、地域の情報サイト、国、SNS など）は、確かめに使わない
const NOT_TOWN = /bjamp|mekata|\/\/[^/]*navi\.|ameblo|goguynet|mhlw\.go|cao\.go|e-gov|note\.com|prtimes|wikipedia|youtube|x\.com|twitter|facebook|instagram|line\.me/;
const KEYWORD = /障害|障がい|障碍/;
// 締め切りの日が、ページにあるか。年がついているときは、年も合うものだけ（3年前の募集のページを、いまの募集と取りちがえないように）
const dayIn = (text, iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  const year = '(?:(?:令和|R)(\\d{1,2})|(20\\d\\d))[年./]?(?:[(（][^)）]{1,8}[)）])?年?';
  return [...text.matchAll(new RegExp(`(?:${year})?(?<!\\d)(?:0?${m}月0?${d}日|0?${m}/0?${d}(?!\\d))`, 'g'))]
    .some(([, wa, ad]) => (wa ? 2018 + Number(wa) === y : ad ? Number(ad) === y : true));
};
// ページの題から、計画の名前を取る。「…について - 宮城県大郷町」のような、まちのサイトの名前をのける
const planOf = (raw, fallback) => {
  const parts = (raw ?? []).filter(Boolean).flatMap((r) => decode(r).replace(/\s+/g, ' ').split(/\s[-|｜]\s|[｜／]|\s\/\s/)).map((x) => x.trim()).filter(Boolean);
  // 障害の言葉の入った題か見出しを使う。「計画・取り組み」のような一覧のページなら、表に書かれていた名前を使う。どちらもなければ、名前を作らない
  const t = parts.find((x) => /障害|障がい|障碍/.test(x) && /計画|意見|パブリック|プラン/.test(x) && x.length <= 100);
  return t ?? (fallback || '障害福祉の計画（名前は、公式ページで）');
};

const pages = new Map();
async function page(url) {
  if (!pages.has(url)) {
    try {
      const got = await get(url, { timeout: 25000, maxBytes: 8 * 1024 * 1024 });
      if (isPdf(got)) pages.set(url, { why: 'PDF' });
      else {
        const html = decodeText(got);
        // 題（title）と見出し（h1〜h3）を、計画の名前の候補にする
        const title = [html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1], ...[...html.matchAll(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi)].map((m) => m[1].replace(/<[^>]+>/g, ''))];
        const text = squash(decode(html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')));
        pages.set(url, { text, title, url: got.url });
      }
    } catch (e) { pages.set(url, { why: e.message }); }
  }
  return pages.get(url);
}

const rows = [];
const left = { 都道府県か一覧にある: 0, 締め切りが過ぎた: 0, 公式ページがない: 0, 確かめられない: 0 };
const missed = [];
for (const c of cands) {
  if (!c.city || skip.has(key(c.pref, c.city))) { left.都道府県か一覧にある++; continue; }
  // 名前が「市」「町」「村」「区」で終わらないものは、表が名前を切ってしまったもの（「つくばみ」）。同じまちが、正しい名前でも入っているので、のける
  if (!/[市町村区]$/.test(String(c.city).replace(/[（(].*/, ''))) { left.名前が切れている = (left.名前が切れている ?? 0) + 1; continue; }
  const ends = (c.ends ?? []).filter((e) => /^\d{4}-\d\d-\d\d$/.test(e));
  if (ends.length && ends.every((e) => e < today)) { left.締め切りが過ぎた++; continue; }
  // まちのドメインらしいもの（lg.jp、city.、town.、vill.）を先に見る
  const urls = (c.urls ?? []).filter((u) => /^https?:\/\//.test(u) && !NOT_TOWN.test(u))
    .sort((a, b) => Number(!/lg\.jp|\/\/(www\.)?(city|town|vill)\./.test(a)) - Number(!/lg\.jp|\/\/(www\.)?(city|town|vill)\./.test(b)));
  if (!urls.length) { left.公式ページがない++; missed.push(`${c.pref} ${c.city}: 公式ページがない`); continue; }
  let hit = null;
  const why = [];
  for (const u of urls) {
    const p = await page(u);
    if (!p.text) { why.push(p.why); continue; }
    const found = ends.filter((e) => e >= today && dayIn(p.text, e)).sort();
    if (p.text.includes(base(c.city)) && KEYWORD.test(p.text) && found.length) {
      // 表によって日付がちがうときは、ページにある日のうち、いちばんあと（始まりの日より、締め切りのほうがあと）
      hit = { pref: c.pref, city: c.city, end: found.at(-1), url: u, plan: planOf(p.title, c.plan) };
      break;
    }
    why.push(`${p.text.includes(base(c.city)) ? '' : 'まちの名前がない '}${KEYWORD.test(p.text) ? '' : '障害の言葉がない '}${found.length ? '' : '締め切りの日がない'}`.trim());
  }
  if (hit) rows.push(hit);
  else { left.確かめられない++; missed.push(`${c.pref} ${c.city}: ${why.join(' / ')}`); }
}

rows.sort((a, b) => a.end.localeCompare(b.end) || a.pref.localeCompare(b.pref, 'ja') || a.city.localeCompare(b.city, 'ja'));
// 1件を1行に書く（あとで、人がファイルを見て、1件ずつ読めるように）
const out = `{
  "made": "${today}",
  "tried": ${cands.length},
  "rows": [
${rows.map((r) => `    ${JSON.stringify(r)}`).join(',\n')}
  ]
}
`;
JSON.parse(out);
writeFileSync(at('data/others.json'), out);
console.log(`候補 ${cands.length}件、載せる ${rows.length}件。のけた: ${Object.entries(left).map(([k, v]) => `${k} ${v}`).join('、')}。見たページ ${pages.size}`);
writeFileSync(at('others-in/missed.txt'), `${today} に確かめられなかった候補（公開しない）\n${missed.join('\n')}\n`);
console.log('確かめられなかった候補は others-in/missed.txt に書いた（公開しない）');
