// Вид «Описание» в Библиотеке: обложка растянута в широкий баннер (library.css, «Описание — как в Steam»).
// Маленькую картинку на такую ширину растягивать нельзя: выйдет мыло. Растяжение до 15 % глаз не замечает, больше — уже заметно:
// тогда картинка стоит как есть (резкая, у правого края), а фоном ей служит её же размытая, затемнённая копия
export const BANNER_UPSCALE = 1.15;

// nw, nh — размер самой картинки; w, h — место под неё. Нужное увеличение при «cover» — большее из двух отношений
export const bannerSmall = (nw, nh, w, h) => nw > 0 && nh > 0 && w > 0 && h > 0 && Math.max(w / nw, h / nh) > BANNER_UPSCALE;

// Баннер включается только на широком окне (на телефоне вид «Описание» — колонкой); тот же порог, что у @media в library.css
export const BANNER_MIN_WIDTH = 761;
export const bannerOn = () => typeof window !== 'undefined' && !!window.matchMedia?.(`(min-width: ${BANNER_MIN_WIDTH}px)`).matches;

// Обработчик onLoad обложки: пометить плитку и отдать фону адрес картинки (как fitWide в coverUrl.js). Адрес — любой, а не только маленькой:
// до 1000 px справа целиком стоит каждая (library.css), а планшет поворачивают уже после загрузки
export const fitBanner = (e) => {
  const img = e.currentTarget;
  const box = img.parentElement;
  if (!box || !bannerOn()) return;
  const small = bannerSmall(img.naturalWidth, img.naturalHeight, box.clientWidth, box.clientHeight);
  box.classList.toggle('pic-small', small);
  box.style.setProperty('--cover', `url(${JSON.stringify(img.currentSrc || img.src)})`);
};
