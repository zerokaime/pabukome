// ほかのまちの募集: 締め切りが過ぎた行を、見る人の端末の日付でかくす。都道府県でしぼる。
// 一覧のページから「この県のほかのまち」で来たときは、その県をえらんだ形で開く（others.html?pref=千葉県）
(() => {
  const $ = (id) => document.getElementById(id);
  const rows = [...document.querySelectorAll('table.others tbody tr')];
  const pref = $('o-pref');
  for (const tr of rows) tr.querySelector('.left').textContent = PC.leftText(tr.dataset.end);
  const draw = () => {
    let n = 0;
    for (const tr of rows) {
      tr.hidden = PC.daysTo(tr.dataset.end) < 0 || (pref.value !== '' && tr.dataset.pref !== pref.value);
      if (!tr.hidden) n++;
    }
    $('o-count').textContent = `${n}件。締め切りの近い順にならんでいます。`;
    $('o-none').hidden = n > 0;
  };
  const want = new URLSearchParams(location.search).get('pref');
  if (want && [...pref.options].some((o) => o.value === want)) pref.value = want;
  pref.addEventListener('change', draw);
  $('o-filters').hidden = false;
  draw();
})();
