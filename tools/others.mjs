// 「ほかのまちの募集」（要約のない、市区町村の意見募集）の一覧を作る。AIは使わない。
// 使い方: node tools/others.mjs            … 上げる準備のたびに動かす。others-in/ の候補をぜんぶ合わせて、公式ページを見直す
//         node tools/others.mjs --force    … その日にもう作り直していても、もう一度見直す
//         node tools/others.mjs <候補のファイル>… … そのファイルだけを候補にする
// 候補のファイル（others-in/ の .json。上げない）は、全国をさがした表や、作業の中で見つけた募集から作る。
//   1件は { "pref": "千葉県", "city": "流山市", "ends": ["2026-12-21"], "urls": ["https://..."], "plan": "表に書かれていた計画の名前" }
//   始まる日がわかるときは "starts": "2027-01-06" も書く。まだ始まっていない募集は、始まる日まで載せない（市区町村の予告は載せない決まり）。始まった日のあとの上げる準備で、自動で入る。
//   全国をさがした表は candidates-年月日.json（名前の日付が「さがした日」になる）。作業の中で見つけたものは found.json に足す。
// まちの公式ページを1回ずつ取ってきて、まちの名前、「障害」の言葉、締め切りの日（月日）が、同じページにあるものだけを、data/others.json に書く。
// AIの表は、ほかのまちのページを出典にしていることがある（12月20日の試しで、米沢市の行に芦屋市のページ）。だから、表をそのまま載せない。
// 入れないもの: 都道府県、もう一覧にあるまち、hidden の案件のまち、締め切りが過ぎたもの、公式ページで確かめられないもの。
// 前に確かめた行で、今回はページにつながらなかった（時間切れ、サーバーのエラー）ものは、消さずに残し、前に確かめた日（seen）を書く。
//   ページが見つからない（404など）ものと、ページから締め切りの日がなくなったものは、のける。
// 締め切りが過ぎた行は、ページで、見る人の端末の日付でかくれる（others.js）。作り直さなくても、まちがった案内にはならない。
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { at, loadCases, squash, todayJst } from './lib.mjs';
import { decode, decodeText, get, isPdf } from './web.mjs';

const args = process.argv.slice(2);
const force = args.includes('--force');
const named = args.filter((a) => !a.startsWith('--'));
const today = todayJst();
const OUT = at('data/others.json');
const IN = at('others-in');
const prev = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : { made: '', rows: [] };

const files = named.length ? named
  : existsSync(IN) ? readdirSync(IN).filter((f) => f.endsWith('.json')).sort().map((f) => `${IN}/${f}`) : [];
// 1日に1回でよい（上げる準備は、1日に何度もある。まちのサーバーに、同じ日に何度も取りに行かない）。候補のファイルが新しくなっていたら、作り直す
if (!named.length && !force && prev.made === today && files.every((f) => statSync(f).mtimeMs <= statSync(OUT).mtimeMs)) {
  console.log(`ほかのまちの募集は、きょう（${today}）もう見直してある（${prev.rows.length}件）。もう一度見直すなら --force`);
  process.exit(0);
}

// まちの名前の「市」「町」「村」「区」をのけた形で、くらべる（表によって「河内長野」「河内長野市」と書き方がちがう）
const base = (c) => { const s = String(c).replace(/[（(].*/, ''); return s.replace(/(市|町|村|区)$/, '') || s; };
const key = (pref, city) => `${pref}|${base(city)}`;
// 候補を合わせるときと、前の一覧とくらべるときは、「市」「町」「村」「区」までの名前でくらべる（福井県の越前市と越前町は、別のまち）
const full = (pref, city) => `${pref}|${String(city).replace(/[（(].*/, '')}`;

// 候補を合わせる。同じまちは1件にして、締め切りの日とページをぜんぶ持つ。前の一覧の行も、候補に入れる（候補のファイルがなくても、見直せる）
const merged = new Map();
const add = (c) => {
  if (!c || !c.pref || !c.city) { merged.set(`?${merged.size}`, c ?? {}); return; }
  const k = full(c.pref, c.city);
  const m = merged.get(k);
  if (!m) { merged.set(k, { ...c, ends: [...(c.ends ?? [])], urls: [...(c.urls ?? [])] }); return; }
  for (const e of c.ends ?? []) if (!m.ends.includes(e)) m.ends.push(e);
  for (const u of c.urls ?? []) if (!m.urls.includes(u)) m.urls.push(u);
  m.plan ||= c.plan;
  m.starts ||= c.starts;
};
let tried = 0;
for (const f of files) { const list = JSON.parse(readFileSync(f, 'utf8')); tried += list.length; list.forEach(add); }
if (!named.length) for (const r of prev.rows) add({ pref: r.pref, city: r.city, ends: [r.end], urls: [r.url], plan: r.plan });
const cands = [...merged.values()];
// 全国をさがした日。candidates-年月日.json の、いちばん新しい日付。なければ、前のまま
const searched = files.map((f) => f.match(/candidates-(\d{4})(\d\d)(\d\d)\.json$/)).filter(Boolean).map((m) => `${m[1]}-${m[2]}-${m[3]}`).sort().at(-1)
  ?? prev.searched ?? prev.made ?? today;
const before = new Map(prev.rows.map((r) => [full(r.pref, r.city), r]));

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
  // 題の終わりについた、まちのサイトの名前をのける（「…について – 川辺町ホームページ」「…意見公募/大河原町」「…意見募集：徳島市公式ウェブサイト」）
  const clean = (x) => x.replace(/\s*[\/／:：–—]\s*[^\/／:：–—]{1,20}(ホームページ|公式ウェブサイト|公式サイト|[市区町村])$/, '').replace(/^[^\s　]{1,12}(ホームページ|公式ウェブサイト|公式サイト)[\s　]+/, '').trim();
  return (t && clean(t)) || fallback || '障害福祉の計画（名前は、公式ページで）';
};

// 同じページは1回だけ取る（いっしょに動いていても、1回）
const pages = new Map();
const page = (url) => {
  if (!pages.has(url)) pages.set(url, (async () => {
    try {
      const got = await get(url, { timeout: 25000, maxBytes: 8 * 1024 * 1024 });
      if (isPdf(got)) return { why: 'PDF' };
      const html = decodeText(got);
      // 題（title）と見出し（h1〜h3）を、計画の名前の候補にする
      const title = [html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1], ...[...html.matchAll(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi)].map((m) => m[1].replace(/<[^>]+>/g, ''))];
      const text = squash(decode(html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')));
      return { text, title, url: got.url };
    } catch (e) { return { why: e.message || 'つながらない' }; }
  })());
  return pages.get(url);
};
// つながらなかっただけ（また開けるかもしれない）か。見つからない（HTTP 4xx）、PDF、大きすぎる、は、ちがう
const passing = (why) => !/^HTTP 4|^PDF$|大きすぎる/.test(why);

const rows = [];
const left = { 都道府県か一覧にある: 0, 名前が切れている: 0, 締め切りが過ぎた: 0, 公式ページがない: 0, 確かめられない: 0, まだ始まっていない: 0 };
const waiting = [];
const missed = [];
const kept = [];
const gone = [];
async function check(c) {
  if (!c.city || skip.has(key(c.pref, c.city))) { left.都道府県か一覧にある++; return; }
  // 名前が「市」「町」「村」「区」で終わらないものは、表が名前を切ってしまったもの（「つくばみ」）。同じまちが、正しい名前でも入っているので、のける
  if (!/[市町村区]$/.test(String(c.city).replace(/[（(].*/, ''))) { left.名前が切れている++; return; }
  const ends = (c.ends ?? []).filter((e) => /^\d{4}-\d\d-\d\d$/.test(e));
  if (ends.length && ends.every((e) => e < today)) { left.締め切りが過ぎた++; return; }
  const was = before.get(full(c.pref, c.city));
  // まちのドメインらしいもの（lg.jp、city.、town.、vill.）を先に見る
  // http:// のアドレスは、https:// で見る（サイトは、http のリンクを出さない）。https で開けなければ、載せない
  const urls = [...new Set((c.urls ?? []).filter((u) => /^https?:\/\//.test(u) && !NOT_TOWN.test(u)).map((u) => u.replace(/^http:\/\//, 'https://')))]
    .sort((a, b) => Number(!/lg\.jp|\/\/(www\.)?(city|town|vill)\./.test(a)) - Number(!/lg\.jp|\/\/(www\.)?(city|town|vill)\./.test(b)));
  if (!urls.length) { left.公式ページがない++; missed.push(`${c.pref} ${c.city}: 公式ページがない`); return; }
  const why = [];
  let wasWhy = null;
  for (const u of urls) {
    const p = await page(u);
    if (!p.text) { why.push(p.why); if (was && u === was.url) wasWhy = p.why; continue; }
    const found = ends.filter((e) => e >= today && dayIn(p.text, e)).sort();
    if (p.text.includes(base(c.city)) && KEYWORD.test(p.text) && found.length) {
      // まだ始まっていない募集（表の始まる日がきょうよりあとで、その日がページにもある）は、始まる日まで載せない
      if (/^\d{4}-\d\d-\d\d$/.test(c.starts ?? '') && c.starts > today && dayIn(p.text, c.starts)) { left.まだ始まっていない++; waiting.push(`${c.pref} ${c.city}（${c.starts} から ${found.at(-1)} まで）`); return; }
      // 表によって日付がちがうときは、ページにある日のうち、いちばんあと（始まりの日より、締め切りのほうがあと）
      rows.push({ pref: c.pref, city: c.city, end: found.at(-1), url: u, plan: planOf(p.title, c.plan) });
      return;
    }
    why.push(`${p.text.includes(base(c.city)) ? '' : 'まちの名前がない '}${KEYWORD.test(p.text) ? '' : '障害の言葉がない '}${found.length ? '' : '締め切りの日がない'}`.trim());
  }
  // 前に確かめた行で、そのページに今回つながらなかっただけなら、残す。前に確かめた日を書く
  if (was && was.end >= today && wasWhy && passing(wasWhy)) {
    rows.push({ ...was, seen: was.seen ?? prev.made });
    kept.push(`${c.pref} ${c.city}: ${wasWhy}（${was.seen ?? prev.made} に確かめたまま）`);
    return;
  }
  left.確かめられない++;
  missed.push(`${c.pref} ${c.city}: ${why.join(' / ')}`);
  if (was && was.end >= today) gone.push(`${c.pref} ${c.city}（${was.end} まで）: ${why.join(' / ')}`);
}
// 6つずつ、いっしょに見る（同じサーバーには、web.mjs が1つずつ順に取りに行く）
const todo = [...cands];
await Promise.all(Array.from({ length: 6 }, async () => { while (todo.length) await check(todo.shift()); }));

rows.sort((a, b) => a.end.localeCompare(b.end) || a.pref.localeCompare(b.pref, 'ja') || a.city.localeCompare(b.city, 'ja'));
missed.sort(); kept.sort(); gone.sort();
const added = rows.filter((r) => !before.has(full(r.pref, r.city))).map((r) => `${r.pref} ${r.city}（${r.end} まで）`);
const moved = rows.filter((r) => { const w = before.get(full(r.pref, r.city)); return w && w.end !== r.end; }).map((r) => `${r.pref} ${r.city}（${before.get(full(r.pref, r.city)).end} → ${r.end}）`);
// 1件を1行に書く（あとで、人がファイルを見て、1件ずつ読めるように）
const out = `{
  "made": "${today}",
  "searched": "${searched}",
  "tried": ${tried || prev.tried || cands.length},
  "rows": [
${rows.map((r) => `    ${JSON.stringify(r)}`).join(',\n')}
  ]
}
`;
JSON.parse(out);
writeFileSync(OUT, out);
console.log(`候補 ${cands.length}件、載せる ${rows.length}件（前は ${prev.rows.filter((r) => r.end >= today).length}件）。のけた: ${Object.entries(left).map(([k, v]) => `${k} ${v}`).join('、')}。見たページ ${pages.size}`);
if (added.length) console.log(`新しく入った ${added.length}件: ${added.join('、')}`);
if (moved.length) console.log(`締め切りの日が変わった ${moved.length}件: ${moved.join('、')}`);
if (waiting.length) console.log(`まだ始まっていないので、載せていない ${waiting.length}件: ${waiting.sort().join('、')}`);
if (kept.length) console.log(`つながらず、前のまま残した ${kept.length}件:\n  ${kept.join('\n  ')}`);
if (gone.length) console.log(`前はあったが、今回は確かめられず、のけた ${gone.length}件:\n  ${gone.join('\n  ')}`);
if (existsSync(IN)) {
  writeFileSync(`${IN}/missed.txt`, `${today} に確かめられなかった候補（公開しない）\n${missed.join('\n')}\n`);
  console.log('確かめられなかった候補は others-in/missed.txt に書いた（公開しない）');
}
