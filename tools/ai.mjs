// Claude の API を呼ぶ部品。外のライブラリを使わず、Node の fetch で呼ぶ。
// キーは、環境変数 ANTHROPIC_API_KEY から読む（GitHub の Secrets）。キーを、コードやファイルに書かない。
// 試すとき: 環境変数 PABUKOME_MOCK に、まねの答えを返すプログラム（.mjs）の場所を書くと、API を呼ばずに、それを使う。
//   そのプログラムは respond(kind, body, meta) を持ち、{ text } か、JSON にできるものを返す。
// 使った量と、金額の見込みは ledger にたまる。PABUKOME_MAX_USD（1回の実行で使ってよいドル。ふつうは 40）をこえそうなら止まる。
import { pathToFileURL } from 'node:url';

// MODEL は、さがす係と、案件づくり（決まった形の JSON で答えさせる所）。SUMMARY_MODEL は、要約を書く、確かめる、直す所。
// 2026-12-24 に、神戸市の要約で 5.5 と 5.6 をくらべて、要約だけを 5.6 にした（運営者が決めた）。さがす係と案件づくりは、5.6 でまだ試していないので、5.5 のまま
export const MODEL = process.env.PABUKOME_MODEL || 'claude-opus-5-5';
export const SUMMARY_MODEL = process.env.PABUKOME_SUMMARY_MODEL || 'claude-opus-5-6';
export const MAX_USD = Number(process.env.PABUKOME_MAX_USD || 40);
const API = 'https://api.anthropic.com/v1';
const VERSION = '2026-10-21';
// 安全のためのしくみがまちがって断ったときに、別のモデルでやり直してもらう（サーバーの側でする）
const BETA = 'server-side-fallback-2026-07-01';

// 100万トークンあたりのドル（2026年11月の表）。in=入力、out=出力、w5m/w1h=キャッシュに書く、read=キャッシュから読む
const PRICE = {
  'claude-opus-5-6': { in: 4, out: 20, w5m: 5, w1h: 8, read: 0.2 }, // 5.5 と同じ値段
  'claude-opus-5-5': { in: 4, out: 20, w5m: 5, w1h: 8, read: 0.2 },
  'claude-opus-5': { in: 5, out: 25, w5m: 6.25, w1h: 10, read: 0.5 },
  'claude-opus-4-8': { in: 5, out: 25, w5m: 6.25, w1h: 10, read: 0.5 },
};
const priceOf = (m) => PRICE[m] ?? PRICE[MODEL] ?? PRICE['claude-opus-5-5'];

export const ledger = { calls: 0, input: 0, write: 0, read: 0, output: 0, usd: 0, byKind: {}, models: {}, refusals: 0, errors: [] };

// 続けても同じ失敗になるエラー（残高、キー、使える量の上限など）。これが出たら、AI を使う作業は、そこでやめる
export class StopError extends Error {
  constructor(message, kind = 'api') { super(message); this.kind = kind; } // kind: api（APIのエラー）か budget（1回の上限の金額）
}
export class ApiError extends Error {
  constructor(status, type, code, message) {
    super(`${status} ${type}${code ? `（${code}）` : ''}: ${message}`);
    Object.assign(this, { status, type, code });
  }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// 試しのモードで使う、トークンの数のおおよそ（日本語は1.5文字で1トークンくらい。PDFは1枚2500トークンくらい）
const textOf = (x) => (typeof x === 'string' ? x : Array.isArray(x) ? x.map((b) => (b.type === 'text' ? b.text : '')).join('') : '');
const approx = (system, messages, meta) => Math.round((textOf(system).length + messages.map((m) => textOf(m.content)).join('').length) / 1.5 + (meta?.pages ?? 0) * 2500);
let mock;
const mockOn = () => Boolean(process.env.PABUKOME_MOCK);
async function loadMock() {
  mock ??= await import(pathToFileURL(process.env.PABUKOME_MOCK).href);
  return mock;
}

// beta: 断られたときに別のモデルでやり直す仕組み（fallbacks）を使う呼び出しだけ、つける
function headers(beta = true) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new StopError('ANTHROPIC_API_KEY がない（GitHub の Settings → Secrets に入れる）', 'api');
  return { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': VERSION, ...(beta && { 'anthropic-beta': BETA }) };
}

// 使った量を、金額にして ledger に足す
function account(kind, usage, model, asked = MODEL) {
  ledger.models[asked] = (ledger.models[asked] ?? 0) + 1;
  // 別のモデルでやり直したときは、1回ごとの量（iterations）が来る。やり直した分は、そのモデルの値段で数える
  const parts = usage?.iterations?.length ? usage.iterations.map((u) => [u, u.type === 'fallback_message' ? model : asked]) : [[usage ?? {}, model]];
  let usd = 0;
  for (const [u, m] of parts) {
    const p = priceOf(m);
    const w1h = u.cache_creation?.ephemeral_1h_input_tokens ?? 0;
    const wAll = u.cache_creation_input_tokens ?? 0;
    const row = { input: u.input_tokens ?? 0, write: wAll, read: u.cache_read_input_tokens ?? 0, output: u.output_tokens ?? 0 };
    usd += (row.input * p.in + (wAll - w1h) * p.w5m + w1h * p.w1h + row.read * p.read + row.output * p.out) / 1e6;
    for (const k of Object.keys(row)) ledger[k] += row[k];
  }
  ledger.usd += usd;
  const b = (ledger.byKind[kind] ??= { calls: 0, usd: 0 });
  b.calls++;
  b.usd += usd;
  return usd;
}

// エラーの形を読む。文の中身ではなく、番号と種類で分ける
async function errorOf(res) {
  let j = {};
  try { j = await res.json(); } catch {}
  const e = j.error ?? {};
  return new ApiError(res.status, e.type ?? 'error', e.details?.error_code, e.message ?? res.statusText);
}
// 400（頼み方のまちがい）が、続けて3回出たら止める。残高がないときや、使える金額の上限に届いたときは、400 で返ってくることがある
let bad400 = 0;
const retryable = (e) => (e.status === 429 && e.code !== 'enforced_spend_limit_reached') || [500, 502, 503, 504, 529].includes(e.status) || e.type === 'overloaded_error' || e.type === 'api_error';
const fatal = (e) => [401, 402, 403].includes(e.status) || e.code === 'enforced_spend_limit_reached' || e.type === 'billing_error' || e.type === 'authentication_error' || e.type === 'permission_error' || e.status === 404;

// SSE（少しずつ届く返事）を読んで、ひとつの返事にまとめる
async function readStream(res, asked = MODEL) {
  const dec = new TextDecoder();
  const blocks = [];
  let usage = {}, stop = null, model = asked, buf = '';
  for await (const chunk of res.body) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const ev = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const data = ev.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('');
      if (!data) continue;
      const d = JSON.parse(data);
      if (d.type === 'message_start') { usage = { ...d.message.usage }; model = d.message.model ?? model; }
      else if (d.type === 'content_block_start') blocks[d.index] = { ...d.content_block, text: d.content_block.text ?? '' };
      else if (d.type === 'content_block_delta' && d.delta.type === 'text_delta') blocks[d.index].text += d.delta.text;
      else if (d.type === 'message_delta') { stop = d.delta?.stop_reason ?? stop; usage = { ...usage, ...d.usage }; }
      else if (d.type === 'error') throw new ApiError(200, d.error?.type ?? 'error', d.error?.details?.error_code, d.error?.message ?? '');
    }
  }
  const text = blocks.filter((b) => b?.type === 'text').map((b) => b.text).join('');
  return { text, stop, usage, model };
}

// 長い返事を待つあいだ、キャッシュが5分で消えないように、4分ごとに「読むだけ」の合図を送る（max_tokens 0。出力は払わない）
function keepAlive(kind, body) {
  const ping = async () => {
    try {
      const res = await fetch(`${API}/messages`, { method: 'POST', headers: headers(false), body: JSON.stringify({ ...body, stream: false, max_tokens: 0, fallbacks: undefined }), signal: AbortSignal.timeout(120000) });
      if (res.ok) account(`${kind}（キャッシュの保ち）`, (await res.json()).usage, body.model, body.model);
    } catch {}
  };
  const t = setInterval(ping, 4 * 60 * 1000);
  return () => clearInterval(t);
}

/**
 * 1回呼ぶ。返すのは { text, json, stop, usage, usd, model }。
 * stop が 'refusal' のときは、断られた（text は空か、とちゅうまで）。
 * format に JSON の形（schema）をわたすと、その形の JSON で返ってくる。
 */
export async function call({ kind, system, messages, effort = 'medium', maxTokens = 32000, format, keepWarm = false, meta, model = MODEL } = {}) {
  if (ledger.usd >= MAX_USD) throw new StopError(`1回の実行で使ってよい金額（${MAX_USD}ドル）に届いた`, 'budget');
  const body = {
    model,
    max_tokens: maxTokens,
    stream: true,
    ...(system && { system }),
    messages,
    output_config: { effort, ...(format && { format: { type: 'json_schema', schema: format } }) },
    fallbacks: 'default',
  };
  ledger.calls++;
  if (mockOn()) {
    const out = await (await loadMock()).respond(kind, body, meta);
    const text = typeof out === 'string' ? out : out?.text ?? JSON.stringify(out);
    const usage = out?.usage ?? { input_tokens: approx(system, messages, meta), output_tokens: Math.round(text.length / 1.5) + 2000 };
    const usd = account(kind, usage, model, model);
    return { text, json: parseJson(text), stop: out?.stop ?? 'end_turn', usage, usd, model };
  }
  let lastError;
  for (let attempt = 0; attempt < 5; attempt++) {
    let stopKeep = () => {};
    try {
      const res = await fetch(`${API}/messages`, { method: 'POST', headers: headers(), body: JSON.stringify(body), signal: AbortSignal.timeout(60 * 60 * 1000) });
      if (!res.ok) {
        const e = await errorOf(res);
        if (retryable(e) && attempt < 4) {
          const after = Number(res.headers.get('retry-after'));
          await wait((after > 0 ? after : [10, 30, 60, 120][attempt]) * 1000);
          lastError = e;
          continue;
        }
        throw e;
      }
      if (keepWarm) stopKeep = keepAlive(kind, body);
      const r = await readStream(res, model);
      stopKeep();
      const usd = account(kind, r.usage, r.model, model);
      bad400 = 0;
      // 決まった形（format）で答えさせたのに、形に合わない答えで止まった（Claude 5.5 より新しいモデルで、まれに起きる。お金はかかる）。
      // 公式の説明のとおり、その答えは捨てて、同じ頼みを送り直す。2回やり直しても同じなら、読めなかった答えとして返す（json は null）
      if (r.stop === 'schema_enforcement_failed') {
        if (attempt < 2) { lastError = new Error('AIの答えが、決めた形に合わなかった（schema_enforcement_failed）'); continue; }
        return { ...r, json: null, usd };
      }
      if (r.stop === 'refusal') ledger.refusals++;
      return { ...r, json: parseJson(r.text), usd };
    } catch (e) {
      stopKeep();
      if (e instanceof StopError) throw e;
      if (e instanceof ApiError) {
        if (fatal(e)) { ledger.errors.push(e.message); throw new StopError(e.message); }
        if (e.status === 200 && retryable(e) && attempt < 4) { lastError = e; await wait([10, 30, 60, 120][attempt] * 1000); continue; }
        ledger.errors.push(e.message);
        if (e.status === 400 && ++bad400 >= 3) throw new StopError(`400 のエラーが3回続いたので止めた（残高や、使える金額の上限を見てください）: ${e.message}`);
        throw e;
      }
      // ネットワークの失敗
      lastError = e;
      if (attempt < 4) { await wait([10, 30, 60, 120][attempt] * 1000); continue; }
      ledger.errors.push(String(e.message ?? e));
      throw e;
    }
  }
  ledger.errors.push(lastError?.message ?? '不明');
  throw lastError;
}

// トークンの数を数える（お金はかからない）。試しのときは、文字の数から見積もる
export async function countTokens({ system, messages, meta, model = MODEL }) {
  if (mockOn()) {
    const m = await loadMock();
    if (m.countTokens) return m.countTokens({ system, messages }, meta);
    return approx(system, messages, meta);
  }
  const res = await fetch(`${API}/messages/count_tokens`, { method: 'POST', headers: headers(false), body: JSON.stringify({ model, system, messages }), signal: AbortSignal.timeout(300000) });
  if (!res.ok) {
    const e = await errorOf(res);
    if (fatal(e)) { ledger.errors.push(e.message); throw new StopError(e.message); }
    throw e;
  }
  return (await res.json()).input_tokens;
}

// 返事の中の JSON を取り出す。```json の囲みがあれば、その中。なければ、最初の { から最後の } まで
export function parseJson(text) {
  if (!text) return null;
  const fenced = [...text.matchAll(/```(?:json)?\s*\n([\s\S]*?)\n```/g)].map((m) => m[1]);
  for (const s of [...fenced.reverse(), text, text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)]) {
    try { return JSON.parse(s); } catch {}
  }
  return null;
}

export const usdText = (n) => `${n.toFixed(2)}ドル`;
export function ledgerText() {
  const l = ledger;
  const k = Object.entries(l.byKind).map(([name, b]) => `${name} ${b.calls}回 ${usdText(b.usd)}`).join('、');
  return [
    `AI（${Object.keys(l.models).join('、') || MODEL}）を ${l.calls} 回よんだ。金額の見込みは ${usdText(l.usd)}（1回の上限は ${usdText(MAX_USD)}）。${mockOn() ? '（試しのモード。本当には使っていない）' : ''}`,
    `トークン: 入力 ${l.input.toLocaleString()}、キャッシュに書く ${l.write.toLocaleString()}、キャッシュから読む ${l.read.toLocaleString()}、出力 ${l.output.toLocaleString()}`,
    k && `内わけ: ${k}`,
    l.refusals ? `AIが断った回数: ${l.refusals}` : '',
  ].filter(Boolean);
}
