// data のJSONから、公開するページ（docs）を作る。
// 使い方: node tools/build.mjs
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { at, formsOf, isDay, jaDate, loadCases, mailsOf, readJson, readJsonIf, todayJst, topicPrint } from './lib.mjs';

const site = readJson('data/site.json');
const AREAS = readJson('data/areas.json'); // 暮らしに近い順。押すだけで使える文も、ここにある
const log = readJsonIf('data/check-log.json', { date: '', results: {} });
// 下書きが作られた回数（count.mjs が書く）。site.json の counterUrl が空なら、数えないし、見せないし、ページはどこにも通信しない
const COUNTER = site.counterUrl && site.baseUrl ? new URL(site.counterUrl).origin : '';
const HOME = site.baseUrl ? new URL(site.baseUrl).origin : '';
const counts = readJsonIf('data/counts.json', { date: '', cases: {} });
// ほかのまちの募集（要約なし）。tools/others.mjs が、公式ページで締め切りの日を確かめて書く
const othersData = readJsonIf('data/others.json', { made: '', rows: [] });
// 全国をさがした日（searched）と、まちの公式ページを見直した日（made）は、別の日。両方を書く（見直した日だけを書くと、その日に全国をさがしたように読める）
const othersDay = (iso, year = false) => { const [y, m, d] = iso.split('-').map(Number); return `${year ? `${y}年` : ''}${m}月${d}日`; };
const othersWhen = () => { const s = othersData.searched || othersData.made; return s === othersData.made ? `全国をさがして、公式ページを確かめたのは${othersDay(s, true)}です。` : `全国をさがしたのは${othersDay(s, true)}、公式ページを見直したのは${othersDay(othersData.made)}です。${othersDay(s)}よりあとに始まった募集は、入っていないことがあります。`; };
// 「このサイト」の「最近の更新」。使う人に関係のあることだけを、手で書く。新しい順に5つまで出す
const arc = readJsonIf('data/archive.json', { on: '', cases: 0, missing: [] }); // 原文の控え。tools/archive.mjs が書く
const updates = [...readJsonIf('data/updates.json', [])].sort((a, b) => b.on.localeCompare(a.on)).slice(0, 5);
const today = todayJst();
const LEVELS = ['国', '都道府県', '市区町村'];
const PREFS = '北海道 青森県 岩手県 宮城県 秋田県 山形県 福島県 茨城県 栃木県 群馬県 埼玉県 千葉県 東京都 神奈川県 新潟県 富山県 石川県 福井県 山梨県 長野県 岐阜県 静岡県 愛知県 三重県 滋賀県 京都府 大阪府 兵庫県 奈良県 和歌山県 鳥取県 島根県 岡山県 広島県 山口県 徳島県 香川県 愛媛県 高知県 福岡県 佐賀県 長崎県 熊本県 大分県 宮崎県 鹿児島県 沖縄県'.split(' ');

// ---- 文字をページに入れるとき、必ず安全な形にする ----
class Html { constructor(s) { this.s = s; } }
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const put = (v) => (v == null || v === false ? '' : Array.isArray(v) ? v.map(put).join('') : v instanceof Html ? v.s : esc(v));
const html = (s, ...v) => new Html(s.map((x, i) => x + (i < v.length ? put(v[i]) : '')).join(''));
const link = (url, text) => html`<a href="${url}">${text}</a>`;
// gone: 受付のあとで、開けなくなったリンク（{ on: 見た日, urls: 開けなかったアドレス }）。リンクは外さず、横に、見た日と事実だけを書く
const goneNote = (c, url) => c.gone?.urls?.includes(url) && html` <span class="small">（${Number(c.gone.on.slice(5, 7))}月${Number(c.gone.on.slice(8, 10))}日に見たとき、開けませんでした）</span>`;
// 出し方の1行。メールで、文字が「アドレス。注意書き」の形のときは、アドレスだけをリンクにして、注意書きは次の行に出す
const wayText = (w) => {
  const to = /^mailto:(.+)$/.exec(w.url ?? '')?.[1];
  if (to && w.text.startsWith(to + '。') && w.text.length > to.length + 1) return html`${link(w.url, to)}<br>${w.text.slice(to.length + 1)}`;
  return w.url ? link(w.url, w.text) : w.text;
};
const ul = (items) => html`<ul>${items.map((x) => html`<li>${x}</li>`)}</ul>`;

// ---- データの確かめ ----
const stop = []; // あれば、ページを作らずに止まる
const ask = [];  // 公開の前に決めること、直すこと
const KEYS = ['file', 'id', 'added', 'level', 'pref', 'city', 'field', 'name', 'short', 'start', 'end', 'endTime', 'endNote', 'when', 'page', 'quote', 'who', 'need', 'ways', 'alt', 'notice', 'gone', 'docs', 'office', 'result', 'prev', 'summary', 'hidden', 'checked', 'cross'];
// hidden のある案件は、一覧にも、ページにも、お知らせにも出さない（ファイルは消さない）
const cases = loadCases().filter((c) => !c.hidden);
// 要約の中の項目に、その分野の名前と、押すだけで使える文を足して、暮らしに近い順にならべる
const rank = (id) => (AREAS.findIndex((a) => a.id === id) + 1) || 99;
const topicsOf = (c) => (c.summary?.topics ?? []).map((t) => ({ ...AREAS.find((a) => a.id === t.id), ...t })).sort((a, b) => rank(a.id) - rank(b.id));
// 運営者が原文と確かめた所（checked）。確かめたときの中身が、いまの中身と同じものだけを返す。外れたものは gone に入れる
const MARK = { end: '締め切りの日', mail: 'メールアドレス', form: 'フォームが開くこと' };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const marksOf = (c) => {
  const ok = [];
  const gone = [];
  for (const r of Array.isArray(c.checked) ? c.checked : []) {
    if (r.topic) {
      const t = topicsOf(c).find((x) => x.id === r.topic);
      // 追加の確認は、運営者の言葉（note）があれば、それをそのまま出す
      if (t && r.fp === topicPrint(c, r.topic, AREAS)) ok.push({ on: r.on, topic: r.topic, note: r.note, label: `「${t.area}」の${r.note ?? '要約の一部と、押すだけの下書き'}` });
      else gone.push({ key: `topic:${r.topic}`, text: `${r.on} の話題「${r.topic}」` });
      continue;
    }
    for (const k of Object.keys(MARK).filter((x) => r[x] !== undefined)) {
      if (k === 'end' ? r.end === c.end : same(r[k], k === 'mail' ? mailsOf(c) : formsOf(c))) ok.push({ on: r.on, key: k, label: MARK[k] });
      else gone.push({ key: k, text: `${r.on} の${MARK[k]}` });
    }
  }
  // 同じ所を、あとで見直して記録し直したときは、古い記録が外れたことを知らせない
  const again = new Set(ok.map((x) => (x.topic ? `topic:${x.topic}` : x.key)));
  return { ok: ok.map(({ key, ...x }) => x), gone: gone.filter((g) => !again.has(g.key)).map((g) => g.text) };
};
// 12月20日 の形（年と曜日を入れない。かっこの中に入れるため）
const md = (iso) => `${Number(iso.slice(5, 7))}月${Number(iso.slice(8, 10))}日`;
// 確かめた日ごとに、項目をまとめる。「締め切りの日、フォームが開くこと（12月20日）」
// 基本の確認は、日ごとにまとめる。「締め切りの日、フォームが開くこと（12月20日）」
const markText = (ok) => [...ok.reduce((m, x) => m.set(x.on, [...(m.get(x.on) ?? []), x.label]), new Map())]
  .sort(([a], [b]) => a.localeCompare(b)).map(([on, ls]) => `${ls.join('、')}（${md(on)}）`).join('、');
// 案件のページに出す、確かめた所の一覧。基本の確認は1行、追加の確認は1回ごとに1行
const markList = (ok) => {
  const base = ok.filter((x) => !x.topic);
  const more = ok.filter((x) => x.topic).sort((a, b) => a.on.localeCompare(b.on));
  return html`<p>運営者が原文と確かめた所</p>
<ul>${base.length > 0 && html`<li>基本の確認: ${markText(base)}</li>`}${more.map((x) => html`<li>追加の確認: ${x.label}（${md(x.on)}）</li>`)}</ul>`;
};
for (const c of cases) {
  const bad = (why) => stop.push(`${c.file}: ${why}`);
  for (const k of Object.keys(c)) if (!KEYS.includes(k)) bad(`知らない項目「${k}」`);
  for (const k of ['added', 'level', 'field', 'name', 'short', 'page', 'quote', 'office']) if (!c[k]?.length) bad(`「${k}」がない`);
  if (`${c.id}.json` !== c.file || !/^[a-z0-9-]+$/.test(c.id)) bad('id とファイル名がちがう、または使えない文字がある');
  if (!LEVELS.includes(c.level)) bad(`level は ${LEVELS.join('・')} のどれか`);
  if (c.prev && !(c.prev.text && c.prev.url && c.prev.from)) bad('prev には text、url、from が要る');
  if (c.level !== '国' && !PREFS.includes(c.pref)) bad('pref が都道府県の名前でない');
  if (c.level === '市区町村' && !c.city) bad('city がない');
  if (!site.fields.includes(c.field)) bad(`field「${c.field}」が site.json の fields にない`);
  if (c.when ? c.start || c.end : !(isDay(c.start) && isDay(c.end) && c.start <= c.end)) bad('when だけ、または start と end を正しい日付で書く');
  if (c.endTime !== undefined && !(c.end && /^([01]\d|2[0-3]):[0-5]\d$/.test(c.endTime))) bad('endTime は、締め切りの時刻。17:15 の形で、end といっしょに書く');
  if (!c.when) for (const k of ['who', 'need', 'ways', 'docs']) if (!c[k]?.length) bad(`「${k}」がない`);
  for (const u of [c.page, ...(c.docs ?? []).map((d) => d.url), ...(c.ways ?? []).map((w) => w.url).filter(Boolean)]) if (!/^(https:\/\/|mailto:)/.test(u ?? '')) bad(`アドレスが https でない: ${u}`);
  const ids = (c.summary?.topics ?? []).map((t) => t.id);
  if (new Set(ids).size !== ids.length || ids.includes('other')) bad('topics の id が重なっている');
  if (ids.length > 13) bad('topics は13まで（分野の数）');
  for (const t of topicsOf(c)) {
    for (const k of ['area', 'title', 'point', 'facts', 'stances', 'exps']) if (!t[k]?.length) bad(`${t.id} に「${k}」がない`);
    if (t.facts?.length > 3) bad(`${t.id} の facts は3つまで`);
    if (!(t.stances?.length >= 2 && t.stances.length <= 3 && t.stances.every((x) => x.label && x.ask))) bad(`${t.id} の stances は2つか3つで、label と ask がいる`);
    if (t.stances?.some((x, i, a) => /よい$/.test(x.label) !== (i === a.length - 1))) bad(`${t.id} の stances は、最後の1つだけを「〜よい」（この案でよい）にする`);
    if (t.you && !t.you.t) bad(`${t.id} の you に t がない`);
  }
  if (!log.results[c.id] && !(c.end < today)) ask.push(`${c.id}: 締め切りをまだ確かめていない（node tools/check.mjs）`);
  else if (log.results[c.id]?.ok === false) ask.push(`${c.id}: 締め切りの書き方が、公式ページと合わない（${log.results[c.id].note}）`);
  if (log.results[c.id]?.look) ask.push(`${c.id}: 公式ページに見つからないもの: ${log.results[c.id].look.join('、')}`);
  if (c.checked !== undefined) {
    if (!Array.isArray(c.checked)) bad('checked は [ … ] の形で書く');
    else for (const r of c.checked) {
      const ks = Object.keys(r ?? {});
      if (!isDay(r?.on) || r.on > today) bad('checked の on は、確かめた日（今日より先は書けない）');
      if (r?.topic ? !(r.fp && ks.every((k) => ['on', 'topic', 'fp', 'note'].includes(k)) && (r.note === undefined || (typeof r.note === 'string' && r.note.trim()))) : !(ks.length > 1 && ks.every((k) => ['on', ...Object.keys(MARK)].includes(k)))) bad('checked の形がちがう（node tools/mark.mjs で書く）');
    }
    const { gone } = marksOf(c);
    if (gone.length) ask.push(`${c.id}: 中身が変わったので、運営者の印を外した（${gone.join('、')}）。見直したら、node tools/mark.mjs で書き直す`);
  }
}
if (stop.length) { console.error(`直すところがあるので、ページを作りませんでした。\n- ${stop.join('\n- ')}`); process.exit(1); }
cases.sort((a, b) => (a.end ?? '9').localeCompare(b.end ?? '9') || a.id.localeCompare(b.id));

// ---- 共通の形 ----
const placeOf = (c) => [c.pref, c.city].filter(Boolean).join(' ') || '国';
const NAV = [['index.html', '一覧'], ['kakikata.html', '書き方'], ['machi.html', 'まちがないとき'], ['about.html', 'このサイト']];
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'";

// 「ほかにも書いている人がいる」とわかるように、その案件の下書きが作られた回数だけを見せる（合計は出さない。その案件の数と取りちがえるため）。0回のときは、出さない
// 役所が発表した、前回の意見の数。少ない数も、そのまま出す（運営者の考え）。見つからなかった案件には、prev がない
const prevLine = (c) => c.prev && html`<p class="small when-open">${c.prev.text}（${link(c.prev.url, c.prev.from)}）</p>`;
const countLine = (c) => COUNTER && counts.cases[c.id] > 0 && html`<p class="small when-open">${jaDate(counts.date)}までに、このページで${counts.cases[c.id]}回、下書きが作られました。役所に出された数ではありません。</p>`;

// 見た目やプログラムを直したら、この印が変わる。見る人の端末に古いものが残っていても、新しいほうが使われる
const VER = readdirSync(at('tools/page')).sort().reduce((h, f) => h.update(readFileSync(at(`tools/page/${f}`))), createHash('sha256')).digest('hex').slice(0, 8);

// connect は、そのページが通信してよい、ただ1つの相手（回数を数える場所）。ふつうは空で、どこにも通信できない
// titleTag は、検索の結果とブラウザのタブに出る題名だけを変えたいとき。リンクを貼ったときの題名（og:title）は、title のまま
// Google のサーチコンソールで、サイトの持ち主だと確かめるための印。トップページだけに入る。消すと、確認が外れる
const GOOGLE = '<meta name="google-site-verification" content="0-6NlzuO__pXvlvJUF04NQjsGW1_nQnvIQeAmE8kmxE" />';
const pages = []; // 書き出したページ。sitemap.xml に、このまま入る
function page(path, { title, titleTag = title, description = site.description, scripts = [], data, body, connect }) {
  pages.push(path);
  const up = path.includes('/') ? '../' : '';
  const full = title ? `${title} | ${site.name}` : site.name;
  const out = html`<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${new Html(CSP + (connect ? `; connect-src ${connect}` : ''))}">
<meta name="referrer" content="no-referrer">
<title>${titleTag ? `${titleTag} | ${site.name}` : site.name}</title>
<meta name="description" content="${description}">
${path === 'index.html' && new Html(`${GOOGLE}\n`)}<meta property="og:title" content="${full}">
<meta property="og:description" content="${description}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${site.name}">
${site.baseUrl ? html`<meta property="og:url" content="${site.baseUrl}${path === 'index.html' ? '' : path}">
<meta property="og:image" content="${site.baseUrl}og.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${site.name}のロゴ">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="${site.baseUrl}og.png">
<meta name="twitter:image:alt" content="${site.name}のロゴ">
<link rel="alternate" type="application/rss+xml" title="${site.name}" href="${up}feed.xml">` : html`<meta name="twitter:card" content="summary">`}
<link rel="icon" href="${up}icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="${up}apple-touch-icon.png">
<link rel="stylesheet" href="${up}style.css?v=${VER}">
</head>
<body>
<a class="skip" href="#main">本文へ</a>
<header class="top"><div class="wrap wide">
<a class="name" href="${up}index.html">${site.name}</a>${path === 'index.html' && html`
<p class="tagline">障害福祉の計画と決まりに、意見を出すのを手伝うサイトです。</p>`}
<nav aria-label="サイトの中"><ul role="list">${NAV.map(([href, text]) => html`<li><a href="${up}${href}"${href === path && new Html(' aria-current="page"')}>${text}</a></li>`)}</ul></nav>
</div></header>
<main id="main" class="wrap${path === 'index.html' && ' wide'}">
${body}
</main>
<footer class="foot"><div class="wrap wide">
<p>個人が作っているサイトです。役所のサイトではありません。</p>
<p>最終チェック日: ${log.date ? jaDate(log.date) : 'まだ'}。この日に、載せている締め切りを公式ページで確かめました。</p>
${(site.contactUrl || site.repoUrl) && html`<p>${site.contactUrl && link(site.contactUrl, site.contactText || 'まちがいを知らせる')} ${site.repoUrl && link(site.repoUrl, 'GitHub')}</p>`}
</div></footer>
${data && html`<script type="application/json" id="case-data">${new Html(JSON.stringify(data).replace(/</g, '\\u003c'))}</script>`}
${['common.js', ...scripts].map((s) => html`<script src="${up}${s}?v=${VER}" defer></script>\n`)}</body>
</html>
`;
  writeFileSync(at(`docs/${path}`), out.s);
}

// ---- 一覧 ----
const card = (c) => html`<li class="case" data-level="${c.level}" data-pref="${c.pref}" data-city="${c.city}" data-field="${c.field}" data-start="${c.start}" data-end="${c.end}" data-time="${c.endTime}">
<div class="when">${c.end
    ? html`<span>しめきり</span><b>${jaDate(c.end, false).replace(/（.*/, '')}</b><span class="left">受付中</span>`
    : html`<span>しめきり</span><b>まだ</b><span class="left">これから</span>`}</div>
<div class="what"><h3><a href="cases/${c.id}.html"><span>${placeOf(c)}</span> ${c.short}</a></h3>
<p>${c.when ?? `${FIELDS_USED.length > 1 ? `${c.field}　` : ''}${c.summary ? '押すだけで下書きができます' : '要約はまだです'}`}</p></div>
</li>`;
// 市の結果のページ。発表そのものはWordファイルで、スマホで押すと保存になり、開けないことがある（12月20日、運営者が気づいた）。だから、ファイルではなく、ファイルがのっているページにリンクする
const FUKUCHIYAMA = 'https://www.city.fukuchiyama.lg.jp/soshiki/14/62985.html';
// トップの見本。島根県の前回（第7期）の結果のPDF。3ページの6番に、意見と、直す前・直したあとの表がある（同行援護の全県の人数は、令和6年度が78人から111人。12月25日に、AIがPDFを絵で確かめた）。
// 集める対象（国・都道府県・政令市）の中の例にする（12月25日、運営者が決めた。前は福知山市で、いまは「このサイト」と「書き方」に残る）
// 県の「令和5年度パブリックコメント実施結果」のページ（admin/seisaku/koho/come/R05.html）から出ているリンク。計画のページの下にあった同じ中身のPDFは、どのページからもリンクされていないので、使わない
const SHIMANE_PREV = 'https://www.pref.shimane.lg.jp/admin/seisaku/koho/come/R05.data/R6-R8_iken.pdf';
const openNow = cases.filter((c) => c.end && c.end >= today);
const later = cases.filter((c) => !c.end);
const done = cases.filter((c) => c.end && c.end < today);
const list = (id, items) => html`<ul class="cases" id="${id}" role="list">${items.map(card)}</ul>`;
// ほかのまちの募集。あとで一覧に足したまちと、hidden のまちは出さない。締め切りの近い順、同じ日は北から
const townKey = (pref, city) => `${pref}|${String(city).replace(/[（(].*/, '').replace(/(市|町|村|区)$/, '')}`;
const listed = new Set(loadCases().filter((c) => c.city).map((c) => townKey(c.pref, c.city)));
const others = othersData.rows.filter((r) => !listed.has(townKey(r.pref, r.city)) && r.end >= today)
  .sort((a, b) => a.end.localeCompare(b.end) || PREFS.indexOf(a.pref) - PREFS.indexOf(b.pref) || a.city.localeCompare(b.city, 'ja'));
const othersLink = (cls = '') => others.length > 0 && html`<p class="others-link${cls}"><a href="others.html" data-others="${others.map((r) => `${r.pref}|${r.end}`).join(',')}">ここにないまちの募集も、<span class="others-n">${others.length}</span>件あります（要約はありません）</a></p>`;
// 分野が1つしかないときは、分野の名前（card）も、分野をえらぶ欄も出さない
const FIELDS_USED = site.fields.filter((f) => cases.some((c) => c.field === f));

function indexPage() {
  page('index.html', {
    scripts: ['list.js'],
    body: html`<div class="hero">
<h1>1つの質問で、県の計画の数字が直りました。</h1>
<p>島根県の、前回の障害福祉計画の話です。見込みの人数が、実績より大きく減っているのはなぜか、という意見が出ました。県が確かめると、数が逆に書かれていて、同行援護を使う人の見込みは、月78人から111人に直りました（${link(SHIMANE_PREV, '県の発表（PDF）')}の3ページ、6番）。</p>
<p>無料で、登録なしで使えます。メールアドレスも聞きません。書いた意見は、このサイトには送られません。役所には、あなたが自分で出します。${link('about.html', 'このサイトについて')}</p>
</div>
<h2 id="now-h" tabindex="-1">いま出せる意見</h2>
${othersLink()}
<form id="filters" class="filters" hidden>
<div><label for="pref">都道府県・国</label><select id="pref"><option value="">全て</option><option>国</option>${PREFS.map((p) => html`<option>${p}</option>`)}</select></div>
<div><label for="city">市区町村</label><select id="city" disabled><option value="">ぜんぶ</option></select></div>
<div${FIELDS_USED.length < 2 && new Html(' hidden')}><label for="field">分野</label><select id="field"><option value="">ぜんぶ</option>${FIELDS_USED.map((f) => html`<option>${f}</option>`)}</select></div>
</form>
<p id="count" role="status" class="small">締め切りの近い順にならんでいます。</p>
<div id="by-state">
${list('open', openNow)}
<p id="none" class="note" hidden>この分野で、いま出せる案件は、まだ載せていません。${link('machi.html', '自分でさがす方法')}があります。</p>
<div id="later-box"${!later.length && new Html(' hidden')}><h2>これから始まる</h2>${list('later', later)}</div>
</div>
<div id="by-level" class="columns" hidden>
${LEVELS.toReversed().map((l) => html`<section aria-labelledby="h-${l}"><h3 id="h-${l}">${l === '国' ? '国' : html`<span id="${l === '都道府県' ? 'pref-name' : 'city-name'}">${l}</span>`}</h3>
<ul class="cases" id="level-${l}" role="list"></ul>
<p class="note" id="empty-${l}" hidden>${l === '国'
    ? html`いま載せている国の案件は、ありません。国の意見募集は ${link('https://public-comment.e-gov.go.jp/pcm/list', 'e-Gov')} にあります。`
    : html`まだ載せていません。${link('machi.html', '載っていないまちで意見を出す方法')}があります。`}</p>${l === '市区町村' && others.length > 0 && html`
<p id="others-pref" hidden><a href="others.html">この県のほかのまちの募集が、<span id="others-pref-n"></span>件あります（要約はありません）</a></p>`}</section>`)}
</div>
<div id="done-box"${!done.length && new Html(' hidden')}><h2>受付が終わった</h2>${list('done', done)}</div>
<h2>まちが見つからないとき</h2>
<p>載っているのは、全国のぜんぶではありません。載っていないまちでも、自分で案件をさがして、あなたが使うAIに手伝ってもらいながら書けます。</p>
${othersLink()}
<p><a class="button" href="machi.html">載っていないまちで意見を出す</a></p>`,
  });
}

// ---- 案件のページ ----
// 「当てはまるもの」の最初にならべる文
// 「支援者」は、家族、ヘルパー、事業所の職員などを1つにまとめる（12月20日、運営者が決めた）
const SUPPORTER = '私は、障害や病気のある人の支援者です。';
const WHO = ['私は、障害のある本人です。', '私は、病気のある本人です。', SUPPORTER];
const WHO_TOWN = ['このまちに住んでいます。', 'このまちで働いています。', 'このまちの学校に通っています。', '子育てをしています。'];
const whoOf = (c) => (c.field === '障害福祉' ? WHO : [...WHO, ...WHO_TOWN]);
// 国の法令のページ（e-Gov法令検索）の第7条2項。前は内閣府の文字だけのファイルで、スマホで文字化けすることがあった
const LAW = 'https://laws.e-gov.go.jp/law/425AC0000000065#Mp-Ch_3-At_7-Pr_2';
const TSUNAGU = 'https://www8.cao.go.jp/shougai/suishin/sabekai_tsunagu.html';
// さがしても見つからなかった、という文は、さがした範囲（35〜75ページ）も見せる
const pageOf = (f) => (f.range?.[1] > f.range?.[0] ? `${f.p}ページ、さがしたのは${f.range.join('〜')}` : f.p);
// そのページにある言葉（q）がなく、さがした範囲だけの文（「〜は、見つかりませんでした」）
const onlyRange = (f) => !f.q?.length && f.range?.[1] > f.range?.[0];
// 表紙など、ページ番号のない所は、p を0より小さくしておく
const pageText = (f) => (f.p < 1 ? 'の表紙' : `${pageOf(f)}ページ`);
// 原文がPDFなら、そのページを開く。Wordや、押すと保存される形（アドレスが .pdf で終わらない）は、ページを指して開けないので、番号だけを見せる
const isPdf = (s) => /\.pdf$/i.test(s.url);
// ページを指して開けない資料には、理由を一言出す（12月22日。芦北町で、運営者が、リンクがないことに気づいた。こわれて見えるため）
const noPage = (s) => (s.parts || isPdf(s) ? '' : `この資料は、${/\.docx?$/i.test(s.url) ? 'Wordのファイルで' : '押すと保存される形で'}、ページを指して開けません。要約の「原文◯ページ」は、資料を開いて、紙面に書いてあるページ番号でさがしてください。`);
// 文の中の「（24ページ）」「（31、44ページ）」も、原文のそのページを開くリンクにする（12月20日。文の終わりのリンクだけだと、ぜんぶがそのページにあるように見えるため）。
// 「〜」の範囲（さがした範囲や、表の続き）と、すぐ前が別の資料の名前のもの（「仙台市の計画の中間案（26ページ）」など）は、ちがうページを開かないように、文字のままにする
// かっこのない「18ページの表では」「31ページと58ページ」も、同じようにリンクにする（12月20日。北海道の「働く」で、運営者が気づいた）
const IN_PAGE = /(?<![\d,〜~～－-])(\d+(?:[・、]\d+)*)ページ(?![\d〜~～])/g;
const OTHER_DOC = /(案|概要|資料|版|PDF|ＰＤＦ)[の（(]?$/;
const inMatches = (f) => [...String(f.t ?? '').matchAll(IN_PAGE)].filter((m) => !OTHER_DOC.test(f.t.slice(0, m.index)));
const inPages = (f) => [...new Set(inMatches(f).flatMap((m) => m[1].split(/[・、]/).map(Number)))].filter((n) => n !== f.p);
// 原文のページを開くアドレス。原文が、いくつかのPDFに分かれているとき（北海道）は、parts に、どのページがどのPDFかを書く
// （"parts": [{ "url", "from", "to", "offset" }]。そのPDFの何枚目か = ページ + offset）。分かれていない原文は、前と同じ
const pageUrl = (s, n) => {
  const part = (s.parts ?? []).find((x) => n >= x.from && n <= x.to);
  if (part) return `${part.url}#page=${n + part.offset}`;
  return !s.parts && isPdf(s) ? `${s.url}#page=${n + s.offset}` : '';
};
// 原文が、別々の資料（それぞれ1ページから始まる）のとき（香川県の2つの条例の素案、福井県の概要と新旧対照表。12月23日）は、parts に name も書く。
// p は通し番号で書き、ページには「手話言語条例の素案1ページ」のように、その資料の中のページ番号で出す
const named = (s) => (s.parts ?? []).filter((x) => x.name);
const pageName = (s, n) => {
  const x = named(s).find((y) => n >= y.from && n <= y.to);
  return x ? `${x.name}${n - x.from + 1}ページ` : `原文${n}ページ`;
};
const rangeName = (s, [a, b]) => {
  const ps = named(s);
  const one = ps.find((x) => x.from === a && x.to === b);
  if (one) return `「${one.name}」のぜんぶ`;
  if (a === Math.min(...ps.map((x) => x.from)) && b === Math.max(...ps.map((x) => x.to))) return `${ps.map((x) => `「${x.name}」`).join('と')}のぜんぶ`;
  return `${pageName(s, a)}〜${pageName(s, b)}`;
};
const pageLink = (s, n, text) => (pageUrl(s, n) ? html`<a href="${pageUrl(s, n)}">${text}</a>` : text);
const linkPages = (s, f) => {
  const out = [];
  let at0 = 0;
  for (const m of inMatches(f)) {
    out.push(f.t.slice(at0, m.index), m[1].split(/([・、])/).map((x) => (/^\d+$/.test(x) ? pageLink(s, Number(x), x) : x)), 'ページ');
    at0 = m.index + m[0].length;
  }
  out.push(f.t.slice(at0));
  return html`${out}`;
};
// 文の終わりのリンク。文の中に、ほかのページの話があるときは、そのページもならべる（「原文22ページ・24ページ」）
const src = (s, f) => {
  // 「見つからなかった」だけの文は、さがした範囲だとわかるように書き、範囲の初めのページを開く（12月21日。前は、範囲とちがうページが開く所があった）
  if (onlyRange(f)) {
    const seen = inPages(f).map((n, i) => html`${i ? '・' : '原文'}${pageLink(s, n, `${n}ページ`)}`);
    return html`<span class="src">${seen}${seen.length > 0 && '。'}${pageLink(s, f.range[0], named(s).length ? `さがしたのは、${rangeName(s, f.range)}` : `さがしたのは原文${f.range.join('〜')}ページ`)}</span>`;
  }
  const more = inPages(f).map((n) => html`・${pageLink(s, n, `${n}ページ`)}`);
  if (named(s).length && f.p >= 1) return html`<span class="src">${pageLink(s, f.p, pageName(s, f.p))}${f.range?.[1] > f.range?.[0] && `、さがしたのは、${rangeName(s, f.range)}`}</span>`;
  return f.p >= 1 && pageUrl(s, f.p) || isPdf(s) && !s.parts
    ? html`<span class="src"><a href="${pageUrl(s, f.p) || `${s.url}#page=${f.p + s.offset}`}">原文${pageText(f)}</a>${more}</span>`
    : html`<span class="src">原文${pageText(f)}${more}</span>`;
};
// いくつかのページの話がまざる文は、初めに元のページ番号を出す（「63ページ: 課題として、…95ページには、…」。12月21日。岡山市の「家での介助」で、初めの話が何ページかわからない、と運営者が気づいた）。
// 1つのページだけの文と、初めの文にもうページ番号があるものには、出さない。初めの文が、p のページだけの話でないときは、data のその文に "lead": false を書く
const lead = (s, f) => !named(s).length && f.p >= 1 && !onlyRange(f) && f.lead !== false && inPages(f).length > 0 && !/ページ/.test(f.t.split('。')[0]) && html`<b>${pageLink(s, f.p, `${f.p}ページ`)}:</b> `;
const facts = (s, items) => ul(items.map((f) => html`${lead(s, f)}${linkPages(s, f)} ${src(s, f)}`));

const summaryPart = (c) => {
  const s = c.summary;
  const { ok } = marksOf(c);
  if (!s) return html`<h2>要約</h2>
<div class="note"><p>要約はまだです。要約がなくても、下で下書きを作れます。計画の中身は、${link(c.docs[0].url, c.docs[0].text)}で読めます。</p>${ok.length > 0 && html`
<p>運営者が公式ページと確かめた所: ${markText(ok)}。</p>`}</div>`;
  return html`<h2>要約</h2>
<div class="note"><p>AIの要約です。${c.field === '障害福祉' && '障害のある本人の暮らしの目で、まとめています。'}原文はこちら: ${link(s.source.url, c.docs.find((d) => d.url === s.source.url)?.text ?? s.source.text)}${goneNote(c, s.source.url)}</p>
${noPage(s.source) && html`<p>${noPage(s.source)}</p>
`}${ok.length > 0 && html`${markList(ok)}
`}${c.cross && c.cross.made === s.made && html`<p>別の会社のAI（${c.cross.by}）にも、この要約を原文と見くらべさせました（${jaDate(c.cross.on, false)}）。${c.cross.none ? '指摘は、ありませんでした。' : '出た指摘は、要約を作ったAIが原文で確かめてから、直しました。'}</p>
`}<p>${ok.length ? 'ほかの所は、運営者はまだ見ていません。' : '運営者は、まだ原文と見くらべていません。'}大事な数字は、出す前に原文で確かめてください。</p></div>
<details class="topic"><summary><h3 class="topic-h"><span class="area">何が書いてあるか</span></h3></summary><div class="in">${facts(s.source, s.what)}</div></details>
<details class="topic"><summary><h3 class="topic-h"><span class="area">何が変わるか</span></h3></summary><div class="in">${facts(s.source, s.change)}</div></details>`;
};

// 確かめた話題を開くと、いちばん上に出る
const topicMark = (c, id) => marksOf(c).ok.filter((x) => x.topic === id).sort((a, b) => a.on.localeCompare(b.on)).map((x) => (x.note
  ? html`<p class="note">この話題で、運営者が原文と確かめたこと: ${x.note}（${md(x.on)}）。</p>
`
  : html`<p class="note">この話題は、要約の一部と、押すだけの下書きを、運営者が原文と確かめました（${md(x.on)}）。</p>
`));

// 「思うこと」を押すと、その下に出る所。当てはまるもの、自分の言葉。other は、要約にないことを書く所
const ANY = ['足りない。もっと書いてほしい', '変えてほしい', 'よいと思う。進めてほしい', 'わかりにくい'];
const choice = (type, name, value) => html`<label class="choice"><input type="${type}" name="${name}" value="${value}"><span>${value}</span></label>`;
const morePart = (id, exps, other) => html`<div class="more" id="more-${id}" hidden>
${other && html`<div class="field"><label for="place-${id}">計画の、どこについてですか</label>
<p class="small" id="place-hint-${id}">ページ番号や、項目の名前。わからなければ「移動のこと」のような言葉でもかまいません。</p>
<input type="text" id="place-${id}" aria-describedby="place-hint-${id}"></div>
<fieldset><legend>どう思いますか</legend>${ANY.map((x) => choice('radio', `any-${id}`, x))}</fieldset>`}
${exps.length > 0 && html`<fieldset><legend>当てはまるものを押してください</legend>
<p class="small">いくつでもえらべます。なければ、そのままで大丈夫です。</p>${exps.map((x) => choice('checkbox', `exps-${id}`, x))}</fieldset>`}
<div class="field"><label for="exp-${id}">自分の言葉で足す（なくてもかまいません）</label>
<p class="small" id="exp-hint-${id}">いつ、どこで、何に困ったか。ひとことでも、あなたの言葉が入ると強くなります。音声入力の話し言葉のままで大丈夫です。</p>
<textarea id="exp-${id}" rows="3" aria-describedby="exp-hint-${id}"></textarea></div>
<div class="field" id="wish-box-${id}"><label for="wish-${id}">どうしてほしいですか</label><textarea id="wish-${id}" rows="3"></textarea></div></div>`;

// AIに読んでもらう資料
const docsOf = (c) => c.docs.filter((d) => !/用紙|様式|意見書|動画|案内|要領|要項/.test(d.text));

// 要約のない案件だけに出す。AIの役目は、資料を読んで、関係するページをさがすこと。下書きの添削は頼まない
const aiPart = (c) => html`<details class="topic"><summary><span class="area">あなたが使うAIに、関係するページをさがしてもらう</span><span class="ttl">使いたい人だけ。ページ番号が入ると、役所が直す所を見つけやすくなります。</span></summary>
<div class="in">
<p>あなたの文は、変わりません。AIがさがした文だけを、下書きに足します。</p>
<p class="warn">渡した文章は、あなたが使うAIの会社に送られます。名前と住所は、書かないでください。病院や施設の名前は、書くと、あなたのことだとわかりやすくなります。</p>
<ol class="steps">
<li>AIに渡す文章をコピーします。<br><button type="button" id="copy-prompt">AIに渡す文章をコピー</button><span class="status" id="prompt-status" role="status"></span></li>
<li>使っているAIを開きます。無料のままで使えます。<br><span class="row">${AIS()}</span></li>
<li>入力する所に貼り付けて、送ります。「資料が読めません」と言われたら、資料を端末に保存して、いっしょに送ってください: ${docsOf(c).map((d, i) => html`${i > 0 && '、'}${link(d.url, d.text)}`)}</li>
<li><label for="reply">AIの返事をぜんぶコピーして、ここに貼り付けます。さがした文だけが、上の「下書き」に入ります。</label>
<textarea id="reply" rows="3"></textarea>
<p id="reply-why" role="status"></p></li>
</ol>
<details class="topic"><summary><span class="ttl">AIに渡す文章を見る</span></summary><div class="in"><label for="prompt">AIに渡す文章</label><textarea id="prompt" rows="16" readonly></textarea></div></details>
</div></details>`;

const formPart = (c) => html`<noscript><p class="warn">下書き作りは、ブラウザのJavaScriptを使います。いまは止まっているので、動きません。</p></noscript>
<p id="erased" class="note" tabindex="-1" hidden>書いたことを、この端末から消しました。</p>
<h2 id="topics" tabindex="-1">${c.summary ? '意見を書けるところ' : '下書きを作る'}</h2>
<form id="draft-form" autocomplete="off">
<fieldset class="js" hidden><legend>あなたのことで、当てはまるものを押してください</legend>
<p class="small">下書きの初めに入ります。言いたくなければ、押さなくて大丈夫です。家族、ヘルパー、事業所の職員などは、「支援者」をえらんでください。</p>${whoOf(c).map((x) => choice('checkbox', 'who', x))}</fieldset>
${c.summary && html`<p>暮らしに近いものを開いてください。<span class="js" hidden>思うことを押すと、下書きに入ります。いくつでもえらべます。</span></p>
${topicsOf(c).map((t) => html`<details class="topic" id="t-${t.id}"><summary><h3 class="topic-h"><span class="area">${t.area}</span> <span class="ttl">${t.title}</span> <span class="chosen" hidden>えらんでいます</span></h3></summary>
<div class="in">${topicMark(c, t.id)}${t.gloss && html`<p>${linkPages(c.summary.source, { t: t.gloss })}</p>`}
<h4>書いてあること</h4>${facts(c.summary.source, t.facts)}
${t.you && html`<p class="you"><b>暮らしで言うと</b><br>${lead(c.summary.source, t.you)}${linkPages(c.summary.source, t.you)}${t.you.p && html` ${src(c.summary.source, t.you)}`}</p>`}
<h4>どう思いますか</h4>
<ul class="say" role="list">${t.stances.map((x) => html`<li data-topic="${t.id}">${x.label}</li>`)}<li class="js" data-topic="${t.id}" data-own hidden>自分の言葉で書く</li></ul>
${morePart(t.id, t.exps)}</div></details>`)}
<ul class="say js" role="list" hidden><li data-topic="other" data-own>ここにないことを書く</li></ul>`}
<p id="blank" class="warn" tabindex="-1" hidden>意見が、まだ入っていません。「どう思いますか」を1つ押すか、下の欄に少し書くと、下書きができます。</p>
${['other', 'other2', 'other3'].map((id) => morePart(id, [], true))}
<button type="button" id="add-other" hidden>もう1つ、ほかのことを書く</button>
<div class="bar" id="bar" hidden><p id="picked" role="status"></p><button type="submit" class="first">下書きを見る</button></div>
<p class="small" id="saved" role="status"></p>
<button type="button" id="erase" class="js" hidden>書いたことを消す</button>
<div id="erase-ask" class="warn" hidden><p>この案件で書いたことを、この端末から消します。元にもどせません。</p>
<div class="row"><button type="button" id="erase-no">消さない</button><button type="button" id="erase-yes">消す</button></div></div>
</form>
<section id="result" aria-labelledby="result-h" hidden>
<h2 id="result-h" tabindex="-1">あなたの下書き</h2>
<p>このまま出せます。直したい所があれば、自由に直してください。<a href="#topics">ほかの意見も足す</a></p>
<p id="thin" class="note" hidden>「当てはまるもの」と「自分の言葉」が、まだ空いています。1つでも入ると強くなります。<a href="#topics">もどって足す</a></p>
${!c.summary && html`<p id="from-ai" class="note" tabindex="-1" hidden>AIがさがした文を、下書きに足しました。資料のそのページを開いて、本当に書いてあるかを見てください。AIは、まちがえることがあります。</p>`}
<label for="text">下書き</label>
<textarea id="text" rows="14"></textarea>
<p class="count" id="count"></p>
<p id="kept" class="note" hidden>この文章は、上の答えとちがう所があります。自分で直した文章は、そのまま残してあります。</p>
<div class="row"><button type="button" id="swap" hidden>いまの答えで作り直す</button><button type="button" id="undo" hidden>前の文章にもどす</button></div>
<h3>出す</h3>
<p>人の名前や病院の名前が、文章に入っていないかだけ、見てください。意見の中身は、あとで役所のページに載ることがあります。</p>
<p><b>${formNeed(c) ? 'フォームに書くもの' : 'いっしょに書くもの'}:</b> ${formNeed(c) ?? c.need}</p>
${c.ways.filter((w) => w.note).map((w) => html`<p class="note"><b>${w.kind}で出すとき:</b> ${w.note}</p>`)}
${c.ways.some((w) => w.kind === 'フォーム') && html`<p class="warn">出す前に、「コピーだけする」を押して、メモアプリなどに貼り付けて、残しておいてください。役所のフォームは、前の画面にもどると、書いたことが消えることがあります。</p>`}
<div class="row">${sendButtons(c)}<button type="button" id="copy-text">コピーだけする</button></div>
<div id="pieces" hidden><p>1つずつ出すときは、こちらでコピーします。</p><div class="row"></div></div>
<p class="status" id="copy-status" role="status"></p>
<p class="small">下書きは、ボタンを押したときにコピーされます。役所のページで、意見を書く所を長押しして「貼り付け（ペースト）」をえらんでください。パソコンなら、Ctrl と V をいっしょに押します。<a href="#send-h">郵便やファックスなど、ほかの出し方</a></p>
${!c.summary && aiPart(c)}
</section>`;

// 役所のフォームを開いて確かめた「書くもの」。公式ページの決まり（need）と、ちがうことがある
const formNeed = (c) => c.ways.find((w) => w.kind === 'フォーム')?.need;

// 下書きをコピーして、役所の受付を開くボタン。ways に書いた順で、はじめのものを目立たせる
const sendButtons = (c) => {
  const ways = c.ways.filter((w) => w.kind === 'フォーム' || /^mailto:/.test(w.url ?? ''));
  if (!ways.length) return html`<a class="button first" data-send="page" href="${c.page}" target="_blank" rel="noopener">コピーして、公式ページを開く（新しいタブ）</a>`;
  return ways.map((w, i) => (w.kind === 'フォーム'
    ? html`<a class="button${!i && ' first'}" data-send="form"${w.split && new Html(' data-split')} href="${w.url}" target="_blank" rel="noopener">${w.url === c.page ? 'コピーして、公式ページを開く（新しいタブ）' : 'コピーして、役所のフォームを開く（新しいタブ）'}</a>`
    : html`<a class="button${!i && ' first'}" data-send="mail" data-to="${w.url}" data-subject="${w.subject ?? `${c.name}への意見`}" data-fill="${w.fill}" href="${w.url}">メールを開く（下書き入り）</a>`));
};

const AIS = () => [['https://chatgpt.com/', 'ChatGPT'], ['https://gemini.google.com/app', 'Gemini'], ['https://claude.ai/new', 'Claude']].map(([u, t]) => html`<a class="button" href="${u}" target="_blank" rel="noopener">${t}（新しいタブ）</a> `);
// 電話番号は、押せばかけられるようにする
const office = (text) => new Html(esc(text).replace(/電話 ([\d-]+)/, (_, n) => `電話 <a href="tel:${n}">${n}</a>`));

// 電話が使えない人のために、頼む所のファックス番号も見せる
const faxOf = (c) => c.ways.find((w) => w.kind.includes('ファックス'))?.text.match(/\d{2,5}-\d{1,4}-\d{3,4}/)?.[0];

function casePage(c) {
  const open = Boolean(c.end);
  const closed = open && c.end < today;
  const trouble = log.results[c.id]?.ok === false;
  page(`cases/${c.id}.html`, {
    title: `${placeOf(c)} ${c.short}`,
    // 検索の結果では、長い題名のうしろが切れる。まちの名前と「パブリックコメント」を、いつも前に置く（市区町村は、都道府県の名前をはぶく）
    titleTag: `${c.city || c.pref || '国'}のパブリックコメント ${c.short}`,
    description: open ? `${placeOf(c)}が意見を集めています。しめきりは${jaDate(c.end)}。書くための材料と、下書きの骨組み。` : `${placeOf(c)}の意見募集の予定。${c.when}`,
    scripts: open && !closed ? ['text.js', ...(c.summary ? [] : ['prompt.js']), 'draft.js'] : [],
    connect: open && !closed && COUNTER,
    data: open && !closed && {
      id: c.id, name: c.name, page: c.page, docs: docsOf(c), ...(COUNTER ? { counter: COUNTER, home: HOME } : {}),
      topics: topicsOf(c).map(({ id, area, point, stances }) => ({ id, area, point, stances })),
    },
    body: html`${open
      ? html`<div class="deadline"><p class="label">しめきり</p><p class="date">${jaDate(c.end)}</p><p class="left" data-left="${c.end}" data-time="${c.endTime}"></p>
<p>${c.endNote ?? '郵便は、この日までに届くことが必要な場合があります。早めに出すと安心です。'}</p></div>
${closed ? html`<p class="warn">受付は終わりました。</p>` : html`<p class="warn when-closed" data-closed></p>`}
${!closed && c.start > today && html`<p class="warn" data-from="${c.start}">受付は、${jaDate(c.start)}からです。</p>`}`
      : html`<div class="deadline later"><p class="label">まだ始まっていません</p><p class="date">${c.when}</p></div>`}
${c.notice ? html`<p class="warn">${c.notice}</p>` : trouble && !closed && html`<p class="warn">最後に見に行ったとき、公式ページの書き方が変わっていました。締め切りは、${link(c.page, '公式ページ')}で確かめてください。</p>`}
<h1><span>${placeOf(c)}</span> ${c.short}</h1>
<p class="small">正式な名前: ${c.name}</p>
${open && html`<p><b>出せる人:</b> ${c.who}</p>
${!closed && html`<p class="when-open"><a class="button first${!c.summary && ' js'}" href="#topics"${!c.summary && new Html(' hidden')}>すぐに書く</a></p>${prevLine(c)}${countLine(c)}`}`}
${c.result && html`<h2>結果が出ました</h2><p>${c.result.text}</p><p>${link(c.result.url, '市の発表を見る')}</p>`}
${open && html`${summaryPart(c)}
${!closed && html`<div class="when-open">${formPart(c)}
<h2 id="send-h" tabindex="-1">役所に出す</h2>
<p>下書きをコピーして、次のどれかで出します。件名や時間などのくわしい決まりは、${link(c.page, '公式ページ')}にあります。</p>
<p><b>いっしょに書くもの:</b> ${c.need}</p>
<ul class="ways" role="list">${c.ways.map((w) => html`<li><b>${w.kind}</b>${wayText(w)}${w.need && html`<br>書くもの: ${w.need}`}${w.note && html`<br>${w.note}`}</li>`)}</ul>
<h2>書いて出すのが難しいとき</h2>
${c.alt && html`<p>${c.alt}</p>`}
<p>別の方法を、役所に頼めます。障害のある人から申し出があったとき、役所は、負担が重すぎない範囲で、必要な配慮をしなければならないと決まっています（${link(LAW, '障害者差別解消法 第7条2項')}）。このまま読むか、メールやファックスで送ってください。</p>
<p class="note">「障害があって、書いて出すのが難しいです。音声で送る、代わりに書いてもらうなど、別の方法で意見を出せませんか。」</p>
<p>${office(c.office)}${faxOf(c) && html`<br>ファックス ${faxOf(c)}`}</p>
<p class="small">頼んでも断られて困ったときは、国の${link(TSUNAGU, 'つなぐ窓口')}に相談できます。年末年始は休みです。</p></div>`}
<h2>資料</h2>
${ul([...c.docs.map((d) => html`${link(d.url, d.text)}${goneNote(c, d.url)}`), html`${link(c.page, '公式ページ')}${goneNote(c, c.page)}`])}
${c.level === '国' && html`<p class="small">出典: ${link(c.page, 'e-Govパブリック・コメント')}。このページの要約と説明は、その資料を、このサイトが加工して作ったものです。国が作ったものではありません。</p>`}`}
${!open && html`<p>始まったら、このページに締め切りと資料を載せます。待つあいだに、困っていることをメモしておくと、すぐに書けます。</p><p>${link(c.page, '公式ページ')}</p>`}
<div${open && !closed && new Html(' class="when-closed"')}><h2>聞きたいことがあるとき</h2>
<p>${office(c.office)}</p></div>
${log.results[c.id]?.ok && html`<p class="small">この案件の${open ? '締め切り' : '予定'}は、${jaDate(log.date)}に、公式ページで確かめました。</p>`}
<p><a href="../index.html">一覧にもどる</a></p>`,
  });
}

// ---- まちが見つからないとき ----
function machiPage() {
  page('machi.html', {
    title: 'まちが見つからないとき',
    description: 'どのまちでも使える、意見の出し方。案件のさがし方、役所への聞き方、AIに渡す文章。',
    scripts: ['prompt.js', 'machi.js'],
    body: html`<h1>まちが見つからないとき</h1>
<p>このサイトに載っているのは、全国のぜんぶではありません。見落としもあります。載っていないまちでも、募集していれば意見を出せます。このページでは、さがしたり、聞いたり、あなたが使うAIに手伝ってもらったりできます。</p>
<noscript><p class="warn">このページは、ブラウザのJavaScriptを使います。いまは止まっているので、一部が動きません。</p></noscript>
<form id="machi-form" class="js" hidden>
<div class="field"><label for="town">まちの名前</label><input type="text" id="town" placeholder="例: ◯◯市" autocomplete="off"></div>
<div class="field"><label for="plan">どの計画ですか</label><select id="plan">${[['第8期 障害福祉計画', '障害福祉計画（第8期）'], ['第10期 介護保険事業計画', '高齢者と介護保険の計画（第10期）'], ['こども計画', 'こども・子育ての計画'], ['男女共同参画計画', '男女共同参画の計画'], ['総合計画', 'まちぜんたいの計画（総合計画）'], ['', 'きめていない']].map(([v, t]) => html`<option value="${v}">${t}</option>`)}</select></div>
</form>
<h2>1. さがす</h2>
<p>まちの公式ページの「意見募集」や「パブリックコメント」に載ります。</p>
${others.length > 0 && html`<p>${link('others.html', 'ほかのまちの募集')}に、全国のまちの募集をならべています（要約はありません）。</p>`}
<p class="js" hidden><a class="button" id="search" href="https://www.google.com/" target="_blank" rel="noopener">Googleでさがす（新しいタブ）</a></p>
<h2>2. 役所に聞く</h2>
<p>見つからないときは、電話やメールで聞いてください。このまま読めば伝わります。</p>
<p class="note" id="call">「計画の案の意見募集は、いつからいつまでですか。資料は、どこで見られますか。」</p>
<h2>3. あなたが使っているAIに手伝ってもらう</h2>
<p>ChatGPT、Gemini、Claude など、あなたが使っているAIに渡す文章を用意しました。コピーして、いつものようにAIに貼り付けてください。AIが計画をさがして短くまとめ、質問を1つずつして、最後に下書きを書きます。質問には、話し言葉で答えれば大丈夫です。計画の案のPDFがあれば、いっしょに送ると、より確かです。</p>
<p>このページでできるのは、文章を渡す所までです。そのあとは、AIの画面で進みます。</p>
<h3>気をつけること</h3>
<ul>
<li><b>AIが書いた下書きは、出す前に確かめます。</b>AIは、まちがえることがあります。AIが見つけた資料が、役所のページの計画の案と同じか。数字とページ番号が、計画の案に本当にあるか。あなたが言っていないことが、足されていないか。締め切りと出し方は、役所のページで見てください。AIに「ほかには？」と聞くと、確かめたほうがよい所を教えてくれます。</li>
</ul>
<p class="warn">渡した文章と答えは、あなたが使うAIの会社に送られます。名前と住所は、書かないでください。病院や施設の名前は、書くと、あなたのことだとわかりやすくなります。</p>
<h3>AIに渡す</h3>
<div class="js" hidden>
<p><button type="button" class="first" id="copy-prompt">AIに渡す文章をコピー</button><span class="status" id="prompt-status" role="status"></span></p>
<details class="topic"><summary><span class="ttl">AIに渡す文章を見る</span></summary><div class="in"><label for="prompt">AIに渡す文章</label><textarea id="prompt" rows="20" readonly></textarea></div></details>
</div>`,
  });
}

// ---- 届きやすい書き方 ----
const FUJI = 'https://www.city.fuji.shizuoka.jp/documents/5432/f1e59900000037r2.pdf';
const FUNABASHI = 'https://www.city.funabashi.lg.jp/shisei/kouchou/004/23/p123393.html';
const TOYOOKA = 'https://www.city.toyooka.lg.jp/_res/projects/default_project/_page_/001/028/952/2024bosyuukekka.pdf';
const SAKAI = 'https://www.city.sakai.lg.jp/kenko/fukushikaigo/shogaifukushi/77760720240318091718202.html';
function kakikataPage() {
  const pair = (who, url, said, then) => html`<div class="pair"><p><b>出した意見</b><br>${said}</p><p><b>どうなったか</b><br>${then}</p><p class="small">${link(url, who)}</p></div>`;
  page('kakikata.html', {
    title: '届きやすい書き方',
    description: '前回の障害福祉計画で、計画が直った意見は、どう書かれていたか。市の発表から集めました。',
    body: html`<h1>届きやすい書き方</h1>
<p>3年前の障害福祉計画の意見募集で、何が起きたか。5つの市の発表を読みました。どの市も、意見に答えを返しています。</p>
<div class="scroll"><table><thead><tr><th scope="col">市</th><th scope="col">出した人</th><th scope="col">意見</th><th scope="col">計画が直った数</th></tr></thead><tbody>
<tr><th scope="row">${link(FUKUCHIYAMA, '福知山市')}</th><td class="n">3人</td><td class="n">10件</td><td class="n">8件</td></tr>
<tr><th scope="row">${link(FUJI, '富士市')}</th><td class="n">9人</td><td class="n">32件</td><td class="n">6件</td></tr>
<tr><th scope="row">${link(FUNABASHI, '船橋市')}</th><td class="n">4人</td><td class="n">4件</td><td class="n">1件</td></tr>
<tr><th scope="row">${link(TOYOOKA, '豊岡市')}</th><td>書いていない</td><td class="n">3件</td><td>見つからない</td></tr>
<tr><th scope="row">${link(SAKAI, '堺市')}</th><td class="n">96人</td><td class="n">206件</td><td class="n">11か所</td></tr>
</tbody></table></div>
<p>出した人が多いほど、たくさん直るわけではありませんでした。</p>
<p class="small">福知山市の8件は、番号の付け方から見て、1人の意見のようです。中身が変わったのは3件で、あとの5件は、言葉づかい、書きまちがい、図の形の直しでした。富士市の6件は、一部だけ反映したものもふくみます。堺市の11か所は、市が「ご意見等をふまえた修正点」として発表した数です。</p>
<h2>計画が直った意見</h2>
<p>長いものは、短くまとめています。</p>
${pair('富士市の発表 No.24', FUJI, '計画に「福祉避難所」という言葉が出てこない。アンケートでは、避難所で過ごすのが難しいという人がいちばん多い。身近な所に福祉避難所を増やすことと、ひとりひとりの避難の計画を作ることを、書いてほしい。', '福祉避難所のことと、避難の計画を作る取り組みを、計画に書き足すことになりました。')}
${pair('福知山市の発表のページ（Wordファイルの1-6）', FUKUCHIYAMA, '77ページの表。手話通訳などの派遣の見込みが、減っていくのはなぜですか。', '市が見込みを見直して、3年間とも年249件に直しました。質問の形でも、数字が動きました。')}
${pair('富士市の発表 No.5', FUJI, '38ページの、差別をなくす法律の講演会。福祉の事業所だけでなく、企業にも向けてほしい。', '講演会の相手として、企業も書かれることになりました。')}
${pair('船橋市の発表 ④', FUNABASHI, '気づかれにくい発達障害のことも、計画に書いてほしい。', 'いまも、これからも対応していくことが、書き足されました。')}
<p>計画は直らなくても、市のやり方が変わることがあります。福知山市では、目に障害のある人が、この意見募集を課の新着情報にも載せてほしいと書きました。市は、これからは載せるように気をつける、と答えています（${link(FUKUCHIYAMA, '市の発表のページ')}にあるWordファイルの3-1）。</p>
<h2>書き方のこつ</h2>
<p>要約のあるまちのページで「思うこと」を押すと、下の1と2は、はじめから下書きに入ります。「当てはまるもの」を押すと、5も入ります。</p>
<ol class="steps">
<li><b>ページ番号か、項目の名前から書く。</b><br>福知山市、富士市、船橋市で計画が直った15件は、どれも、ページ番号か項目の名前から始まっていました。役所の人が、直す所をすぐ見つけられます。</li>
<li><b>「ここを、こう変えてほしい」まで書く。</b><br>困ったことだけを書くと、答えは返ってきても、計画は直りにくいようです。経験のあとに「だから、ここをこう変えてほしい」と、1文足してください。</li>
<li><b>書いていないことは「書いていない」と言ってよい。</b><br>富士市の福祉避難所は、この形の意見でした。</li>
<li><b>わからないことは、聞いてよい。</b><br>「なぜ減るのですか」と聞いた意見で、数字が直った例があります。</li>
<li><b>自分の経験を入れる。</b><br>困ったこと、助かったことは、あなたにしか書けません。短くてもかまいません。</li>
</ol>
<p class="note">5つの市の例です。こう書けば必ず直る、という意味ではありません。</p>
<p><a class="button first" href="index.html">いま出せる意見を見る</a></p>`,
  });
}

// ---- このサイトについて ----
function aboutPage() {
  page('about.html', {
    title: 'このサイトについて',
    scripts: ['about.js'],
    body: html`<h1>このサイトについて</h1>
<p>障害のある本人が、いちばん少ない手間で、役所の計画に意見を出せるようにするための道具です。</p>
<p>意見を言いたくても、ひとりだと面倒で、出しても変わらない気がして、出せないことがあります。その手間を小さくします。家族、ヘルパー、事業所の人など、支える人も使えます。要約と質問は、本人の暮らしの目で作っています。支える人は、そばで見てきたことを、自分の言葉で書いてください。</p>
<p>個人が作っています。役所のサイトではありません。無料で使えます。</p>
<h2>意見で、計画が変わることがあります</h2>
<p>京都府福知山市の、前回の障害福祉計画の話です。「手話通訳などの派遣の見込みが、減っていくのはなぜですか」という意見が出て、市は、減らない数に直しました（${link(FUKUCHIYAMA, '市の発表のページ')}にあるWordファイルの1-6）。直らない意見も多いです。それでも、調べた5つの市は、どこも答えを返しています（${link('kakikata.html', '届きやすい書き方')}）。</p>
<p>いま、多くのまちが、2027年4月から3年間の計画を作っています。次の機会は、3年後です。</p>
<p>思うことを押すと、意見の形になります。文字を打たなくても書けます。直してほしいことだけでなく、「この見込みでよい」のような、賛成の意見もえらべます。</p>
<p>できた下書きは、あなたが自分で、役所に出します。このサイトが、意見を集めたり、あなたの代わりに出したりすることは、ありません。</p>
<h2>あなたの情報</h2>
${ul([
      'ログインはありません。メールアドレスも聞きません。',
      COUNTER
        ? '書いたことは、あなたの端末（ブラウザ）の中だけに残ります。書いた文も、押した項目も、このサイトは送りません。'
        : '書いたことは、あなたの端末（ブラウザ）の中だけに残ります。このサイトには、送るしくみを入れていません。',
      COUNTER && `「下書きを見る」を押すと、「下書きが1回作られた」という合図と、どの案件のページかだけが、回数を数える場所（${site.counterBy || 'このサイトとは別のコンピューター'}）に送られます。同じ端末の同じ案件は、1回だけです。そのとき、回数を数える場所には、あなたのIPアドレスが見えます。このサイトのプログラムは、IPアドレスを残しません。`,
      '「まちがないとき」のページなどで、あなたがAIに貼り付けた文章は、あなたが使うAIの会社に送られます。',
      html`このサイトは GitHub Pages という場所に置いています。GitHub は、見に来た人のIPアドレスを記録します（${link('https://docs.github.com/ja/pages/getting-started-with-github-pages/what-is-github-pages', 'GitHubの説明')}）。`,
      'ほかの人と同じ端末を使っているときは、書いたことを見られることがあります。下のボタンで消せます。',
    ].filter(Boolean))}
<button type="button" id="erase-all" hidden>この端末に残した下書きを、ぜんぶ消す</button>
<div id="erase-ask" class="warn" hidden><p>ぜんぶの案件の下書きと、えらんだまちを消します。元にもどせません。</p><div class="row"><button type="button" id="erase-no">消さない</button><button type="button" id="erase-yes">消す</button></div></div>
<p id="erased" class="status" role="status"></p>
<h2>要約について</h2>
<p>要約は、AI（Claude）が作っています。書いてある数字や言葉が、原文のそのページに本当にあるかを、プログラムで照らし合わせています。それでも、まちがうことがあります。</p>
<h2>運営者が確かめていること</h2>
<p>運営者は、案件ごとに、決まった所だけを、原文と見くらべています。毎回するのは、基本の確認です。元気な日は、追加の確認もします。</p>
<h3>基本の確認</h3>
${ul([
      '締め切りの日: 公式ページの日付と、このサイトの表示が合っているか。',
      '出す先: メールアドレスを1字ずつ見る。フォームのリンクが開くか。',
    ])}
<h3>追加の確認</h3>
${ul([
      '要約の話題を1つえらび、3〜4文を、ページ番号から原文と見くらべる。えらぶのは、数字（見込みの量、人数、年度、か所数など）が多く出てくる話題です。まちがっていたときに、読む人がいちばん困る所だからです。',
      '同じ話題で、押すだけの下書きを1つ作って読む。原文の中身が頭に入っているので、下書きの数字や言い方が原文と合っているかを、確かめやすいからです。',
    ])}
<p>確かめた所と日付は、案件のページの「要約」のいちばん上に出ます。出ていない所は、運営者が見ていない所です。要約のぜんぶを確かめたわけではないので、出す前に、原文も見てください。締め切りや出し方を直したときと、要約を作り直したときは、その所の印を外します。</p>
<h3>別の会社のAIによる見くらべ</h3>
<p>一部の要約は、別の会社のAI（ChatGPT か Gemini）にも、原文と見くらべさせています。出た指摘は、要約を作ったAIが原文で確かめてから、直します。見くらべた案件のページには、そう書いてあります。運営者の確認とは、別のものです。この見くらべをした案件では、運営者の追加の確認は、押すだけの下書きを1つ作って読むことだけにします。数字の見くらべは、AIにまかせます。</p>
${arc.on && html`<h3>原文の控え</h3>
<p>募集が終わると、役所の資料が開けなくなることがあります。あとで要約を見直せるように、要約に使った原文は、運営者の手元に控えています。${jaDate(arc.on)}現在、${arc.missing.length === 0 ? `要約をつけた${arc.cases}件ぜんぶの控えがあります。` : `要約をつけた${arc.cases}件のうち、${arc.cases - arc.missing.length}件の控えがあります。控えがないのは、${arc.missing.map((m) => m.name).join('、')}です。`}原文が開けなくなった案件は、そのページに、いつ見て開けなかったかを書きます。</p>
`}<h2>載せている案件</h2>
<p>AIが週に1回さがして、見つけた案件です。全国のぜんぶではなく、見落としもあります。障害福祉の計画を主として、締め切りの近い順に載せています。</p>
<p>役所のホームページが作り直されて、公式ページや資料のリンクが、開けなくなることがあります。リンクが開けなくても、募集が終わったとはかぎりません。役所の名前と計画の名前でさがすか、担当の課に聞いてください。</p>
${others.length > 0 && html`<p>このほかに、${link('others.html', 'ほかのまちの募集')}のページに、要約のないまちの募集をならべています。運営者がAI（GeminiとChatGPT）で全国をさがして見つけた募集のうち、このサイトのプログラムが、まちの公式ページで締め切りの日を確かめたものです。${othersWhen()}</p>
`}<p>週に1回、締め切りと出し方を、公式ページと照らし合わせます。最後に確かめた日は、${log.date ? jaDate(log.date) : 'まだありません'}です。</p>
<p>資料は、それぞれの役所のものです。このサイトには写さず、公式ページにリンクしています。</p>
${site.baseUrl && html`<h2>新しい案件を知る</h2>
<p>新しい案件を載せたら、RSSで知らせます。RSSリーダー（お知らせを集めるアプリ）に、下のアドレスを入れてください。ブラウザで開くものでは、ありません。</p>
<p>${site.baseUrl}feed.xml</p>
`}${site.contactUrl && html`<h2>まちがいを見つけたら</h2><p>${link(site.contactUrl, site.contactText || 'こちらへ知らせてください')}</p>`}
${updates.length > 0 && html`<h2>最近の更新</h2>
${ul(updates.map((u) => `${jaDate(u.on, false).replace(/（.*/, '')}: ${u.text}`))}
${site.repoUrl && html`<p>細かい直しは、${link(`${site.repoUrl}/commits/main`, 'GitHubの記録')}で、ぜんぶ見られます。</p>`}
`}<h2>この道具を使いたい人へ</h2>
<p>プログラムは、MITライセンスで公開しています。だれでも、自分のまちのために作り変えて使えます。${site.repoUrl && link(site.repoUrl, 'GitHubで見る')}</p>`,
  });
}

// ---- 新しい案件のお知らせ（RSS） ----
// ---- ほかのまちの募集（要約なし） ----
function othersPage() {
  if (!others.length) return;
  const prefs = PREFS.filter((p) => others.some((r) => r.pref === p));
  page('others.html', {
    title: 'ほかのまちの募集',
    description: '要約のない、全国のまちの障害福祉の計画の意見募集。締め切りの近い順。',
    scripts: ['others.js'],
    body: html`<h1>ほかのまちの募集</h1>
<p>AI（GeminiとChatGPT）で全国をさがして見つけた募集のうち、このサイトのプログラムが、まちの公式ページで締め切りの日を確かめたものです。${othersWhen()}${others.some((r) => r.seen) && `このうち${others.filter((r) => r.seen).length}件は、その日にページにつながらなかったので、前に確かめたときのままです。`}全国のぜんぶではありません。運営者は、1つずつは見ていません。</p>
<p>要約と下書きはありません。書くときは「${link('machi.html', 'まちがないとき')}」のページで、あなたが使うAIに手伝ってもらえます。</p>
<p class="warn">まちの外に住む人は出せないことがあります。出す前に、公式ページで、締め切りと出し方を確かめてください。</p>
<form id="o-filters" class="filters" hidden>
<div><label for="o-pref">都道府県</label><select id="o-pref"><option value="">全て</option>${prefs.map((p) => html`<option>${p}</option>`)}</select></div>
</form>
<p id="o-count" role="status" class="small">${others.length}件。締め切りの近い順にならんでいます。</p>
<table class="others">
<thead><tr><th scope="col">締め切り</th><th scope="col">まちと計画（まちの公式ページ）</th></tr></thead>
<tbody>
${others.map((r) => html`<tr data-pref="${r.pref}" data-end="${r.end}"><td>${jaDate(r.end, false)}<br><span class="left small"></span></td><td><b>${r.pref} ${r.city}</b><br>${link(r.url, r.plan)}</td></tr>
`)}</tbody>
</table>
<p id="o-none" class="note" hidden>いま、この都道府県で受付中のものは、ありません。</p>`,
  });
}

function feed() {
  const items = [...cases].sort((a, b) => b.added.localeCompare(a.added)).slice(0, 30);
  writeFileSync(at('docs/feed.xml'), html`${new Html('<?xml version="1.0" encoding="UTF-8"?>')}
<rss version="2.0"><channel><title>${site.name}</title><link>${site.baseUrl}</link><description>${site.description}</description><language>ja</language>
${items.map((c) => html`<item><title>${placeOf(c)} ${c.short}${c.end && `（${jaDate(c.end, false)}まで）`}</title><link>${site.baseUrl}cases/${c.id}.html</link><guid>${site.baseUrl}cases/${c.id}.html</guid><pubDate>${new Date(`${c.added}T09:00:00+09:00`).toUTCString()}</pubDate><description>${c.when ?? `しめきりは${jaDate(c.end)}です。`}</description></item>
`)}</channel></rss>
`.s);
}

// 検索サイトに渡す、ページの一覧。書き出したページが、ぜんぶ入る（hidden の案件は、ページを作らないので入らない）
function sitemap() {
  writeFileSync(at('docs/sitemap.xml'), html`${new Html('<?xml version="1.0" encoding="UTF-8"?>')}
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${pages.map((p) => html`<url><loc>${site.baseUrl}${p === 'index.html' ? '' : p}</loc></url>
`)}</urlset>
`.s);
}

// ---- 書き出し ----
mkdirSync(at('docs/cases'), { recursive: true });
for (const f of readdirSync(at('tools/page'))) copyFileSync(at(`tools/page/${f}`), at(`docs/${f}`));
writeFileSync(at('docs/.nojekyll'), '');
indexPage(); machiPage(); kakikataPage(); aboutPage(); othersPage();
cases.forEach(casePage);
if (site.baseUrl) { feed(); sitemap(); }

// 公開の前に決めること
if (/仮/.test(site.name)) ask.push('サイトの名前が仮のまま（data/site.json の name）');
if (!site.baseUrl) ask.push('公開するアドレスが空（data/site.json の baseUrl。お知らせのRSSは、これが入ると作られる）');
if (!site.contactUrl) ask.push('まちがいを知らせてもらう連絡先が空（data/site.json の contactUrl）');
if (!existsSync(at('LICENSE')) || /【/.test(readFileSync(at('LICENSE'), 'utf8'))) ask.push('LICENSE に入れる名前が、まだ決まっていない');
const stale = readdirSync(at('docs/cases')).filter((f) => !cases.some((c) => `${c.id}.html` === f));
if (stale.length) ask.push(`一覧から外した案件か、data にない案件のページが、docs に残っている（上げるファイルには入らない。消すかどうかは人が決める）: ${stale.join(', ')}`);
console.log(`ページを作りました。案件 ${cases.length}件（いま出せる ${openNow.length}、これから ${later.length}、終わった ${done.length}）。要約つきは ${cases.filter((c) => c.summary).length}件。`);
if (ask.length) console.log(`\n公開の前に見るもの:\n- ${ask.join('\n- ')}`);
