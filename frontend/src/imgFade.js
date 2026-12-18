// Проявление картинок. CSS прячет такие картинки (opacity: 0, controls.css) до класса .loaded; ставим его
// здесь, одним местом для всей страницы, а не в каждом компоненте: событие load не всплывает, поэтому слушаем на перехвате.
// Картинка, которая уже в кэше браузера (complete при появлении в дереве), получает класс до первой отрисовки — без проявления.
// Упавшая картинка класса не получает и остаётся невидимой, а не рисует значок «битой картинки»
const mark = (img) => img.classList.add('loaded');
const settled = (img) => img.complete && img.naturalWidth > 0;

export function watchImages() {
  document.addEventListener('load', (e) => { if (e.target instanceof HTMLImageElement) mark(e.target); }, true);
  const seen = (node) => {
    if (!(node instanceof Element)) return;
    if (node instanceof HTMLImageElement) { if (settled(node)) mark(node); return; }
    node.querySelectorAll('img').forEach((img) => { if (settled(img)) mark(img); });
  };
  new MutationObserver((list) => { for (const m of list) m.addedNodes.forEach(seen); }).observe(document.documentElement, { childList: true, subtree: true });
  document.querySelectorAll('img').forEach((img) => { if (settled(img)) mark(img); });
}
