// どの道具からも使う、小さな部品
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const at = (p) => join(ROOT, p);
export const readJson = (p) => JSON.parse(readFileSync(at(p), 'utf8'));
export const readJsonIf = (p, fallback) => (existsSync(at(p)) ? readJson(p) : fallback);

export const loadCases = () =>
  readdirSync(at('data/cases'))
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => ({ file: f, ...readJson(`data/cases/${f}`) }));

// 全角と半角、空白や改行のちがいをなくして比べるための形にする
export const squash = (s) => s.normalize('NFKC').replace(/\s+/g, '');

// 日本時間の「今日」を 2026-12-16 の形で返す
export const todayJst = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);

// 本当にある日付か（2027-02-29 のような、ない日付は false）
export const isDay = (s) => /^\d{4}-\d\d-\d\d$/.test(s ?? '') && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;

// 公式ページの締め切りの表記（quote）から、日付を読む。「令和8年12月21日（月）から1月20日（水）まで」「2027年1月15日17時0分」「2027/1/15」「R9.1.15」など
// 年が書かれていないときは、前の日付の年（月日が前にもどるときは、次の年）。一度も年が出てこないときは、年を '' にする
export function quoteDays(quotes) {
  const out = [];
  let year = 0, before = '';
  for (const m of squash((quotes ?? []).join(' / ')).matchAll(/(?:(?:令和|R)(\d{1,2}|元)[年./]|(20\d\d)[年./-])?(?:[(（](?:(?:令和|R)(\d{1,2}|元)|(20\d\d))年?[)）])?年?(?:(\d{1,2})月(\d{1,2})日|(?<=[年./-])(\d{1,2})[./-](\d{1,2})(?!\d))/g)) {
    const wa = m[1] ?? m[3], ad = m[2] ?? m[4];
    const md = `${(m[5] ?? m[7]).padStart(2, '0')}-${(m[6] ?? m[8]).padStart(2, '0')}`;
    if (ad) year = Number(ad);
    else if (wa) year = 2018 + (wa === '元' ? 1 : Number(wa));
    else if (year && md < before) year++;
    before = md;
    out.push({ year: year || '', md });
  }
  return out;
}
// 締め切りの日が、公式ページの表記の日付と合っているか。合う 'ok'、合わない 'bad'、日付が読めない 'unread'
export function endAgrees(end, quotes) {
  const days = quoteDays(quotes);
  if (!days.length) return 'unread';
  const same = (d) => d.md === end.slice(5) && (!d.year || d.year === Number(end.slice(0, 4)));
  if (!days.some(same)) return 'bad';
  // 初めの日付とだけ同じで、もっとあとの日付が書いてあるなら、始まりの日を締め切りに取りちがえている
  return !days.slice(1).some(same) && days.some((d) => d.year && `${d.year}-${d.md}` > end) ? 'bad' : 'ok';
}

const WEEK = ['日', '月', '火', '水', '木', '金', '土'];
export const jaDate = (iso, withYear = true) => {
  const [y, m, d] = iso.split('-').map(Number);
  const w = WEEK[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${withYear ? `${y}年` : ''}${m}月${d}日（${w}）`;
};

// ---- 運営者が原文と確かめた所（checked） ----
// 確かめたときの中身を、いっしょに覚えておく。いまの中身と同じときだけ、ページに印を出す
// （締め切りを直したり、要約を作り直したりしたら、その所の印は、ひとりでに外れる）
// メールで出せる所。mailto: のリンクがない案件（北海道のように、役所が @ を ★ に変えて書き、そのまま載せている所）は、本文のアドレスを使う。
// それもない案件（岐阜県のように、@ のままのアドレスを本文に書いている所）は、本文の @ のアドレスを使う。前の2つがある案件の結果は変わらないので、印は外れない
const MASKED = /[\w.+-]+(?:★|※|＠|\[atmark\]|\(at\))[\w-]+(?:\.[\w-]+)+/g;
const PLAIN = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
export const mailsOf = (c) => {
  const ways = c.ways ?? [];
  const links = ways.map((w) => w.url).filter((u) => /^mailto:/.test(u ?? ''));
  if (links.length) return links.sort();
  const texts = ways.filter((w) => w.kind === 'メール').map((w) => String(w.text ?? ''));
  const masked = texts.flatMap((t) => t.match(MASKED) ?? []);
  return (masked.length ? masked : texts.flatMap((t) => t.match(PLAIN) ?? [])).sort();
};
export const formsOf = (c) => (c.ways ?? []).filter((w) => w.kind === 'フォーム' && w.url).map((w) => w.url).sort();
// 話題の指紋。要約の文、書き出しの文、立場、当てはまるもの（areas.json の文もふくむ）、原文のアドレスとページのずれから作る
export const topicPrint = (c, id, areas) => {
  const t = (c.summary?.topics ?? []).find((x) => x.id === id);
  if (!t) return '';
  const merged = { ...areas.find((a) => a.id === id), ...t };
  // 計算した数の注記（NOTE）は、数や文の中身ではないので、指紋に入れない（あとから注記だけを足しても、印は外れない）
  const body = JSON.stringify([merged, c.summary.source?.url ?? '', c.summary.source?.offset ?? 0]).replaceAll('（原文の数から計算）', '');
  return createHash('sha256').update(body).digest('hex').slice(0, 12);
};

// ---- 原文の数から計算した数 ----
// 原文にそのまま載っていない数（割った、かけた、足した、引いた数）には、すぐあとに、この注記を書く（tools/rules/summary.md の11番）
export const NOTE = '（原文の数から計算）';
// この日より後に作った要約だけ、注記があるかを機械で見る（前の要約には、注記をつけ直していない。12月19日に運営者が決めた）
export const NOTE_FROM = '2026-12-20';
// 計算の式。原文の数を「+ - * /」でつなぎ、「=答え」で終える。左から順に計算して、答えに四捨五入で合うか
export const calcOk = (x) => {
  const [left, right] = String(x).split('=');
  if (!/^[\d.]+([-+*/][\d.]+)+$/.test(left ?? '') || !/^[\d.]+$/.test(right ?? '')) return false;
  const [first, ...rest] = left.match(/[-+*/]?[\d.]+/g);
  const v = rest.reduce((a, t) => { const n = Number(t.slice(1)); return t[0] === '*' ? a * n : t[0] === '/' ? a / n : t[0] === '+' ? a + n : a - n; }, Number(first));
  return Math.abs(v - right) <= 0.5 / 10 ** (right.split('.')[1]?.length ?? 0);
};
// 式の答えの数のすぐあとに、注記があるか。間に、単位（倍、人、時間、％など）が入ってよい
export const noteOk = (text, x) => {
  const a = String(x).split('=')[1];
  if (!a) return false;
  const s = String(text).normalize('NFKC').replace(/(\d),(?=\d{3})/g, '$1');
  return new RegExp(`(?<![\\d.])${a.replace('.', '\\.')}(?![\\d.])[^\\d(、。]{0,6}\\(原文の数から計算\\)`).test(s);
};
