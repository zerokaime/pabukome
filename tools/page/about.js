// この端末に残した下書きと、えらんだまちを、ぜんぶ消す
(() => {
  const $ = (id) => document.getElementById(id);
  $('erase-all').hidden = false;
  $('erase-all').addEventListener('click', () => { $('erase-ask').hidden = false; $('erase-no').focus(); });
  $('erase-no').addEventListener('click', () => { $('erase-ask').hidden = true; $('erase-all').focus(); });
  $('erase-yes').addEventListener('click', () => {
    const keys = PC.store.keys();
    keys.forEach((k) => PC.store.del(k));
    $('erase-ask').hidden = true;
    $('erased').textContent = PC.store.keys().length ? '消せませんでした。ブラウザの設定から、このサイトのデータ（Cookie とサイトデータ）を消してください。' : keys.length ? 'ぜんぶ消しました。' : '残っているものは、ありませんでした。';
    $('erase-all').focus();
  });
})();
