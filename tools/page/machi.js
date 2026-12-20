// 「まちが見つからないとき」: さがすリンクと、どのまちでも使えるAIへの文章を作る
(() => {
  const $ = (id) => document.getElementById(id);
  const draw = () => {
    const town = $('town').value.trim(), plan = $('plan').value, url = $('url').value.trim();
    $('search').href = `https://www.google.com/search?q=${encodeURIComponent([town, plan, '意見募集 パブリックコメント'].filter(Boolean).join(' '))}`;
    $('call').textContent = `「${plan || '計画の案'}の意見募集は、いつからいつまでですか。資料は、どこで見られますか。」`;
    $('prompt').value = PC.anyTown({ town, plan, url });
  };
  const area = PC.store.get('pabukome:area');
  if (area?.city && area.city !== '*') $('town').value = area.city;
  for (const id of ['town', 'plan', 'url']) $(id).addEventListener('input', draw);
  $('copy-prompt').addEventListener('click', () => PC.copy($('prompt').value, $('prompt'), $('prompt-status')));
  $('machi-form').addEventListener('submit', (e) => e.preventDefault());
  for (const el of document.querySelectorAll('.js')) el.hidden = false;
  draw();
})();
