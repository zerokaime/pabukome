// 下書きが作られた回数を数える、小さなプログラム（Cloudflare Workers に置く）。
// 受け取るのは、案件の id だけ。IPアドレス、端末を見分ける印、書いた文は、保存しない。クッキーも使わない。
// 使うもの: D1 のデータベース1つ。このプログラムからの呼び名（バインディング）は DB。表は、最初に呼ばれたときに作る。
// 自分の町の版では、下の SITE を、自分のサイトのアドレス（https://〜 の、最初の / の前まで）に書きかえる。

const SITE = 'https://zerokaime.github.io'; // このサイトのページからの合図だけを数える
const ID = /^[a-z0-9-]{1,60}$/;             // 案件の id の形
const MAX_IDS = 500;                        // でたらめな id で、表が大きくならないようにする

const head = { 'Access-Control-Allow-Origin': SITE, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const answer = (status, body) => new Response(body ? JSON.stringify(body) : null, { status, headers: body ? { ...head, 'Content-Type': 'application/json; charset=utf-8' } : head });

const TABLE = 'CREATE TABLE IF NOT EXISTS counts (id TEXT PRIMARY KEY, n INTEGER NOT NULL)';
// もうある id は1ふやす。新しい id は、表に空きがあるときだけ足す
const HIT = 'INSERT INTO counts (id, n) SELECT ?1, 1 WHERE (SELECT COUNT(*) FROM counts) < ?2 OR EXISTS (SELECT 1 FROM counts WHERE id = ?1) ON CONFLICT(id) DO UPDATE SET n = n + 1';
const ALL = 'SELECT id, n FROM counts ORDER BY id';

// 表がまだないときは、作ってからやり直す
async function withTable(db, work) {
  try { return await work(); } catch { await db.prepare(TABLE).run(); return work(); }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      // 1回ふやす。ページから: POST /hit?c=案件のid
      if (url.pathname === '/hit' && request.method === 'POST') {
        if (request.headers.get('Origin') !== SITE) return answer(403);
        const id = url.searchParams.get('c') ?? '';
        if (!ID.test(id)) return answer(400);
        await withTable(env.DB, () => env.DB.prepare(HIT).bind(id, MAX_IDS).run());
        return answer(204);
      }
      // いまの数を返す。ページを作るとき（tools/count.mjs）に使う: GET /counts
      if (url.pathname === '/counts' && request.method === 'GET') {
        const { results } = await withTable(env.DB, () => env.DB.prepare(ALL).all());
        return answer(200, { cases: Object.fromEntries(results.map((r) => [r.id, r.n])) });
      }
      return answer(404);
    } catch {
      return answer(500);
    }
  },
};
