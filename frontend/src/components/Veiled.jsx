import { useGameVeil } from '../hiddenTags';

// Блок с обложкой игры, закрытый списком «Не показывать» при «размывать» (hiddenTags.js). Обёртка вместо хука — для мест,
// где обложек много в одном списке или компонент без тела. as — тег блока
const Veiled = ({ game, t, as: Tag = 'div', children, ...rest }) => {
  const veil = useGameVeil(t);
  return <Tag {...rest} {...veil(game)}>{children}</Tag>;
};

export default Veiled;
