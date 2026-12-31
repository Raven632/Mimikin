// Ключи плиток для React. У двух альбомов бывает одно имя (CG и анимация из той же папки), а с одинаковым ключом React при смене вкладки
// оставлял на экране лишнюю плитку прежней. Первый — под своим именем (плитка живёт дальше, когда вкладку сменили), повторы — с номером
export function uniqueKeys(names) {
  const seen = new Map();
  return names.map((name) => {
    const n = seen.get(name) || 0;
    seen.set(name, n + 1);
    return n ? `${name}\n#${n}` : name;
  });
}
