// ほかのまちの募集: 締め切りが過ぎた行を、見る人の端末の日付でかくす。都道府県でしぼる。
// えらんだ県は、この端末の中にだけ覚える（pabukome:others）。まちのページを開いてもどったときも、その県の一覧が出る。
// 一覧のページの「この県のほかのまち」も、ここに県を書いてから開く。アドレスに県の名前はつけない（どこにも送らない）
(() => {
  const $ = (id) => document.getElementById(id);
  const rows = [...document.querySelectorAll('table.others tbody tr')];
  const pref = $('o-pref');
  const draw = () => {
    let n = 0;
    for (const tr of rows) {
      tr.hidden = PC.daysTo(tr.dataset.end) < 0 || (pref.value !== '' && tr.dataset.pref !== pref.value);
      if (!tr.hidden) n++;
    }
    $('o-count').textContent = `${n}件。締め切りの近い順にならんでいます。`;
    $('o-none').hidden = n > 0;
  };
  const KEY = 'pabukome:others';
  const want = PC.store.get(KEY)?.pref ?? '';
  if ([...pref.options].some((o) => o.value === want)) pref.value = want;
  pref.addEventListener('change', () => { PC.store.set(KEY, { pref: pref.value }); draw(); });
  $('o-filters').hidden = false;
  PC.onDay(() => {
    for (const tr of rows) tr.querySelector('.left').textContent = PC.leftText(tr.dataset.end);
    draw();
  });
})();
