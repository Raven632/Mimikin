import { useMemo } from 'react';
import { generate } from 'lean-qr';
import { toSvgPath } from 'lean-qr/extras/svg';

// Рисуем векторно: при --zoom на больших экранах растровый код размылся бы, и камера его не прочла.
// Тихая зона в 4 клетки входит в сам рисунок — её требует стандарт QR
const QrCode = ({ text, label, className = 'phone-link-code' }) => {
  const { path, size } = useMemo(() => {
    const code = generate(text);
    return { path: toSvgPath(code), size: code.size };
  }, [text]);
  return (
    <svg className={className} viewBox={`-4 -4 ${size + 8} ${size + 8}`} role="img" aria-label={label} shapeRendering="crispEdges">
      <path d={path} />
    </svg>
  );
};

export default QrCode;
