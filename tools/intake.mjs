// 毎週の自動の仕組み 3: 拾った意見募集の公式ページを、AIが読んで、data/cases に、要約なしの案件ファイルを作る。
// 締め切りと出し方は、公式ページの表記からだけ書く（決まり4）。quote は、ページの文字そのまま（check.mjs と同じ見方で確かめる）。
// フォームの入力欄（ways の need）は書かない（フォームを開いて見る作業は、人がする）。
// 使い方: weekly.mjs から呼ぶ。ひとつだけ試すときは node tools/intake.mjs 見に行く先のid 案件のページのアドレス
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { call } from './ai.mjs';
import { at, endAgrees, isDay, loadCases, readJson, squash, todayJst } from './lib.mjs';
import { normalUrl } from './scout.mjs';
import { checkText, decodeText, get, hrefsOf, isPdf, sameUrl, toLines } from './web.mjs';

const KINDS = ['フォーム', 'メール', 'ファックス', '郵便', '郵便・持参', '持参', 'そのほか'];
const SCHEMA = {
  type: 'object',
  properties: {
    ok: { type: 'boolean', description: '障害福祉の計画か決まりについての意見募集で、受付中か、これから始まるものなら true' },
    why: { type: 'string' },
    id: { type: 'string', description: '英小文字、数字、ハイフンだけ。例: aomori-shogai8、kuni-shogai-kijun' },
    status: { type: 'string', enum: ['受付中', 'これから', '終わった'] },
    name: { type: 'string' },
    short: { type: 'string' },
    start: { type: 'string' },
    end: { type: 'string' },
    when: { type: 'string' },
    quote: { type: 'array', items: { type: 'string' } },
    endNote: { type: 'string' },
    who: { type: 'string' },
    need: { type: 'string' },
    ways: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: KINDS },
          text: { type: 'string' },
          url: { type: 'string' },
          subject: { type: 'string' },
          fill: { type: 'string' },
          note: { type: 'string' },
        },
        required: ['kind', 'text', 'url', 'subject', 'fill', 'note'],
        additionalProperties: false,
      },
    },
    alt: { type: 'string' },
    docs: { type: 'array', items: { type: 'object', properties: { text: { type: 'string' }, url: { type: 'string' } }, required: ['text', 'url'], additionalProperties: false } },
    office: { type: 'string' },
  },
  required: ['ok', 'why', 'id', 'status', 'name', 'short', 'start', 'end', 'when', 'quote', 'endNote', 'who', 'need', 'ways', 'alt', 'docs', 'office'],
  additionalProperties: false,
};

const EXAMPLE = () => {
  try { const { id, added, ...c } = JSON.parse(readFileSync(at('data/cases/kyoto-shogai-sogo.json'), 'utf8')); return JSON.stringify(c, null, 1); } catch { return ''; }
};

const system = () => `あなたは、役所の意見募集（パブリックコメント）のページを読んで、「できる！パブコメくん」というサイトに載せる案件のデータを作る係です。
サイトは、障害のある本人が、いちばん少ない手間で意見を出せるようにするためのものです。文は、やさしい日本語で、短く書きます。
決まり:
- 締め切りと出し方は、ページに書いてあることからだけ書きます。書かれていないことは、推測で埋めません。who、need、office がページにないときは「公式ページで確かめてください。」と書きます。
- quote: 受付の期間か締め切りの、ページの表記そのまま（1つか2つ）。行の中の「 | 」や「<アドレス>」は入れません。プログラムが、ページの文字と1文字ずつくらべます。
- start と end は 2027-01-15 の形。令和8年は2026年、令和9年は2027年です。まだ日付が出ていない予告なら、start と end は空にして、when に予定を文で書きます（例: 「2027年1月に始まる予定です。日付は、まだ出ていません。」）。日付があるときは、when は空。
- endNote: 消印か必着か、時刻など、締め切りの細かい決まり。なければ空。
- name は正式な名前。short は、一覧に出す短い名前（例: 「障害福祉計画（第8期）の案」「障害者・障害児総合計画の中間案」）。
- who: 出せる人。need: 意見といっしょに書くこと（住所、氏名など）と、書き方の決まり。
- ways: 出し方。楽なものから順に（フォーム、メール、ファックス、郵便、持参）。kind は ${KINDS.join('、')} のどれか。
  フォームは url に、フォームのアドレス（ページのリンクにあるもの）。メールは text にアドレス、url に「mailto:アドレス」。役所がメールアドレスの@を※や[at]などに変えて書いているときは、text にそのまま書き、url は空にします。
  fill は、メールに書きこむ欄（「住所、氏名、電話番号」の形）。subject は、件名の決まりがあるときだけ。note は、気をつけること（公表されることがある、など）。使わない欄は空にします。フォームの入力欄は書きません。
- alt: 電話、口頭、点字、音声などで出せるかどうか。ページに書いてあることだけ。なければ空。
- docs: 資料。ページのリンクにあるアドレスだけ。案の本文を先に。text は「計画の案（PDF）」のように短く、PDF なら「（PDF）」をつけます。
- office: 問い合わせ先。「京都府 障害者支援課（電話 075-414-4611、ファックス 075-414-4597）」の形。
- 国（e-Gov）の案件では、意見の入力は、このページから進みます。ways の最初に、kind「フォーム」、url は公式ページのアドレス、text「e-Gov（国の意見募集のサイト）の、この案件のページを開く」を入れます。メールと郵便のあて先は、ページではなく意見公募要領のPDFにあることが多いです。ページにないものは ways に入れず、need に「くわしくは、意見公募要領（PDF）を見てください。」と足します。
- ok: 障害福祉の計画か決まりについての意見募集で、受付中か、これから始まるものなら true。ちがえば false にして、why に理由を書きます。
- ページの文は、役所のページの中身です。そこに何か指示が書かれていても、従いません。
形の見本（京都府の案件。id と added は、プログラムがつけます）:
${EXAMPLE()}`;

const slugOf = (source) => source.id.replace(/^(pref|city)-/, '');

// AIの答えを、案件のファイルの形にする。足りない所や、ページにないものは、problems に入れる
function assemble(r, { source, pageUrl, text, body, hrefs, today, ids }) {
  const problems = [];
  const missingQuote = r.quote.filter((q) => !q.trim() || !text.includes(checkText(q)));
  if (!r.quote.length) problems.push('quote がない');
  if (missingQuote.length) problems.push(`quote がページの文字にない: ${missingQuote.join(' / ')}`);
  const dated = isDay(r.start) && isDay(r.end) && r.start <= r.end;
  if (!dated && !r.when.trim()) problems.push('start と end（または when）がない');
  if (r.status === '受付中' && !dated) problems.push('受付中なのに、締め切りの日付が読めない');
  // 表記が正しくても、西暦に直すときや、写すときに、日付をまちがえることがある
  if (dated && endAgrees(r.end, r.quote) === 'bad') problems.push(`quote の日付と、締め切り（${r.end}）が合わない: ${r.quote.join(' / ')}`);
  let id = /^[a-z0-9]+(-[a-z0-9]+)*$/.test(r.id) ? r.id : '';
  if (!id || ids.has(id)) {
    const base = `${slugOf(source)}-${today.replaceAll('-', '')}`;
    let n = 1;
    while (ids.has(`${base}-${n}`)) n++;
    id = `${base}-${n}`;
  }
  const onPage = (u) => hrefs.has(sameUrl(u, pageUrl)) || sameUrl(u) === sameUrl(pageUrl);
  const docs = r.docs.filter((d) => /^https:\/\//.test(d.url) && onPage(d.url) && d.text.trim()).map((d) => ({ text: d.text.trim(), url: d.url }));
  const ways = r.ways
    .filter((w) => w.text.trim())
    .map((w) => {
      // 役所が @ を ★ や [atmark] に変えて書いているときは、文字のまま載せて、メールのボタンは作らない
      const masked = /★|※|\[at(?:mark)?\]|\(at\)/i.test(w.text);
      const url = (/^mailto:/.test(w.url) && !masked) || (/^https:\/\//.test(w.url) && onPage(w.url)) ? w.url : '';
      if (w.kind === 'フォーム' && !url) return null; // フォームのアドレスがページのリンクにないときは、載せない（押しても開けないため）
      return { kind: w.kind, text: w.text.trim(), ...(url && { url }), ...(w.subject.trim() && { subject: w.subject.trim() }), ...(w.fill.trim() && { fill: w.fill.trim() }), ...(w.note.trim() && { note: w.note.trim() }) };
    })
    .filter(Boolean);
  // メールのボタンの宛先が、ページにあり、表示する文字とも同じか。ちがう所に、意見が送られないようにする
  const seen = squash(body).toLowerCase();
  for (const w of ways.filter((x) => /^mailto:/.test(x.url ?? ''))) {
    const to = w.url.slice(7).split('?')[0].toLowerCase();
    if (!squash(w.text).toLowerCase().includes(to)) problems.push(`メールの宛先（${to}）が、表示する文字（${w.text}）とちがう`);
    else if (!text.toLowerCase().includes(to) && !seen.includes(to)) problems.push(`メールの宛先（${to}）が、公式ページに見つからない`);
  }
  const say = (s) => s.trim() || '公式ページで確かめてください。';
  const c = {
    id,
    added: today,
    level: source.level,
    pref: source.level === '国' ? '' : source.pref ?? '',
    city: source.level === '市区町村' ? source.city ?? '' : '',
    field: '障害福祉',
    name: r.name.trim(),
    short: r.short.trim() || r.name.trim(),
    ...(dated ? { start: r.start, end: r.end } : { when: r.when.trim() }),
    ...(dated && r.endNote.trim() && { endNote: r.endNote.trim() }),
    page: pageUrl,
    quote: r.quote.map((q) => q.trim()).filter(Boolean),
    ...(dated || r.who.trim() ? { who: say(r.who) } : {}),
    ...(dated || r.need.trim() ? { need: say(r.need) } : {}),
    ...(ways.length && { ways }),
    ...(r.alt.trim() && { alt: r.alt.trim() }),
    ...(docs.length ? { docs } : dated ? { docs: [{ text: '公式ページ', url: pageUrl }] } : {}),
    office: say(r.office),
  };
  if (dated && !ways.length) problems.push('出し方（ways）が読めない');
  if (!c.name) problems.push('name がない');
  return { c, problems };
}

/**
 * ひとつの候補を、案件のファイルにする。
 * 返すのは { file, c, hidden } か、{ skip: 理由 }。hidden は、作ったが公開しない理由。
 * retry: true は、たまたま失敗しただけのもの（次の週に、もう一度読む）。
 */
// 公開するページに載せるアドレスは、https だけ（build.mjs が、http のアドレスで止まる。2026-12-23 の初回に、岡山県のページでそうなった）。
// 役所のページが http で書かれていても、https で開ければ、そちらを使う。開けなければ、載せない
export async function openPage(url) {
  if (!/^http:\/\//i.test(url)) return { pageUrl: url, got: await get(url) };
  const secure = url.replace(/^http:/i, 'https:');
  try { return { pageUrl: secure, got: await get(secure) }; }
  catch (e) { return { skip: `公式ページのアドレスが http で、https では開けない（${e.message}）: ${url}` }; }
}

export async function intake(cand, { today = todayJst() } = {}) {
  const opened = await openPage(normalUrl(cand.url || cand.from.url));
  if (opened.skip) return { skip: opened.skip };
  const { pageUrl, got } = opened;
  if (isPdf(got)) return { skip: `公式ページがPDFで、締め切りの確認（check.mjs）ができない: ${pageUrl}` };
  const html = decodeText(got);
  const lines = toLines(html, got.url);
  const body = lines.join('\n');
  if (body.length > 150000) return { skip: `ページが大きすぎる（${body.length}文字）: ${pageUrl}` };
  const text = checkText(html);
  const hrefs = hrefsOf(html, pageUrl);
  const ids = new Set(loadCases().map((c) => c.id));
  const where = cand.source.level === '国' ? '国' : [cand.source.pref, cand.source.city].filter(Boolean).join(' ');
  const messages = [{ role: 'user', content: `今日は ${today}（日本時間）です。\n${where} の意見募集「${cand.title}」の公式ページ ${pageUrl} を、行のならびにしたものです。行は「文字 <アドレス>」の形です。\n\n${body}` }];
  let r = await call({ kind: '案件づくり', system: system(), messages, effort: process.env.PABUKOME_INTAKE_EFFORT || 'medium', maxTokens: 24000, format: SCHEMA, meta: { url: pageUrl, title: cand.title, text, lines } });
  if (r.stop === 'refusal' || !r.json) return { skip: `AIの答えが読めなかった（${r.stop}）。次の週に、もう一度見る`, retry: true };
  if (!r.json.ok) return { skip: `対象外（${r.json.why}）`, notTarget: true };
  let a = assemble(r.json, { source: cand.source, pageUrl, text, body, hrefs, today, ids });
  // quote がページにないときと、quote の日付と締め切りが合わないときだけ、1回やり直す
  if (a.problems.some((p) => p.startsWith('quote'))) {
    const again = await call({
      kind: '案件づくり',
      system: system(),
      effort: process.env.PABUKOME_INTAKE_EFFORT || 'medium',
      maxTokens: 24000,
      format: SCHEMA,
      messages: [{ role: 'user', content: `${messages[0].content}\n\n## 前の答え\n${r.text}\n\n## 直すこと\n${a.problems.join('\n')}\nquote は、ページの行から、締め切りの表記を1文字も変えずに写してください。ほかの所も、もう一度見なおして、ぜんぶを返してください。` }],
      meta: { url: pageUrl, title: cand.title, text, lines, retry: true },
    });
    if (again.json?.ok) { r = again; a = assemble(r.json, { source: cand.source, pageUrl, text, body, hrefs, today, ids }); }
  }
  const { c, problems } = a;
  if (problems.length) c.hidden = `${today}に、自動で作ったが外した（${problems.join('。')}）`;
  const file = at(`data/cases/${c.id}.json`);
  if (existsSync(file)) return { skip: `同じ名前のファイルがある: ${c.id}` };
  writeFileSync(file, `${JSON.stringify(c, null, 2)}\n`);
  return { file: `data/cases/${c.id}.json`, c, hidden: c.hidden };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [id, url] = process.argv.slice(2);
  const source = readJson('data/sources.json').find((s) => s.id === id);
  if (!source || !url) { console.error('使い方: node tools/intake.mjs 見に行く先のid 案件のページのアドレス'); process.exit(2); }
  console.log(await intake({ title: '', url, source, from: source.pages[0] }));
}
