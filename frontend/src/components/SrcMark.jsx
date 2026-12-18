import { IconLink } from './icons';

// Знак сайта в строках «Источники» и «Есть и на других сайтах»: первая буква названия золотом в рамке — тот же знак, что в окне «Изменить»
// (.edit-link-logo). Логотипы сайтов были у половины строк, у остальных — пустое место; теперь знак есть у каждой, колонка ровная.
// plain — незнакомый сайт без своего значка: значок ссылки, как в «Изменить»
const SrcMark = ({ name, plain = false }) => (
  <span className="edit-link-logo" aria-hidden="true">{plain ? <IconLink /> : String(name || '?').charAt(0).toUpperCase()}</span>
);

export default SrcMark;
