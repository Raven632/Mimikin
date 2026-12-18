// Расшифровка картинок RPG Maker MV/MZ на устройстве — тот же код, что у сервера (api/src/utils/rpgCrypt.js: headOf, pngKey,
// decrypt), байт в байт, только на Uint8Array: в браузере нет Buffer, а на http по локальной сети нет и crypto.subtle.
// Ключ (hex) присылает сервер в /api/gallery/:id (crypt): у ART он уже выведен из MD5 — MD5 браузер сам не умеет.
// Шифр — заголовок и XOR первых 16 (RPGM) или 32 (ART) байт; дальше файл как есть
const ART = Uint8Array.from('ART\0ENCRYPTER100FREE\0VERSION\0\0\0\0', (ch) => ch.charCodeAt(0));
// Первые 16 байт любого PNG: подпись и начало блока IHDR
export const PNG_HEAD = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52]);

// Длина заголовка — она же сколько байт за ним сложено с ключом; 0 — файл не зашифрован
export function headOf(u) {
  if (!u || u.length < 4) return 0;
  if (u[0] === 0x52 && u[1] === 0x50 && u[2] === 0x47 && u[3] === 0x4d) return 16;
  if (u.length < ART.length) return 0;
  for (let i = 0; i < ART.length; i++) if (u[i] !== ART[i]) return 0;
  return 32;
}

// Как bytesOf сервера: пары hex-цифр; пара не из цифр даёт NaN, а XOR с NaN байт не меняет — так же, как в Buffer
const bytesOf = (hex) => String(hex || '').match(/../g)?.map((x) => parseInt(x, 16)) || [];
const toHex = (u) => Array.from(u, (b) => b.toString(16).padStart(2, '0')).join('');

// Ключ из самой зашифрованной картинки (hex): её первые 16 байт — PNG_HEAD. У ART этого хватает на весь ключ — вторая
// половина та же задом наперёд. '' — не зашифрована или слишком короткая
export function pngKey(u) {
  const n = headOf(u);
  if (!n || u.length < n + 16) return '';
  const k = Uint8Array.from(PNG_HEAD, (b, i) => u[n + i] ^ b);
  if (n !== 32) return toHex(k);
  const both = new Uint8Array(32);
  both.set(k);
  both.set(k.slice().reverse(), 16);
  return toHex(both);
}

// Расшифровать файл. Не зашифрован — тот же массив без копии; иначе новый, без заголовка. У RPGM без ключа снимается только
// заголовок (как у сервера), картинке ART ключ не нужен — он в ней самой (pngKey)
export function decrypt(u, keyHex) {
  const n = headOf(u);
  if (!n) return u;
  const out = u.slice(n);
  let key = bytesOf(keyHex);
  if (n === 32 && key.length !== 32) key = bytesOf(pngKey(u));
  if (key.length) for (let i = 0; i < n && i < out.length; i++) out[i] ^= key[i % key.length];
  return out;
}

// Тип картинки по первым байтам. Сервер всё незнакомое отдаёт как image/png (браузер разберётся сам); здесь незнакомое — ''
// (не расшифровалось, платный ART, не картинка): такую картинку покажет сервер
export function sniffType(u) {
  if (!u || u.length < 4) return '';
  if (u[0] === 0x89 && u[1] === 0x50 && u[2] === 0x4e && u[3] === 0x47) return 'image/png';
  if (u[0] === 0xff && u[1] === 0xd8) return 'image/jpeg';
  if (u[0] === 0x47 && u[1] === 0x49 && u[2] === 0x46 && u[3] === 0x38) return 'image/gif';
  if (u.length >= 12 && u[0] === 0x52 && u[1] === 0x49 && u[2] === 0x46 && u[3] === 0x46
    && u[8] === 0x57 && u[9] === 0x45 && u[10] === 0x42 && u[11] === 0x50) return 'image/webp';
  return '';
}

// Цветовые пометки, которых ffmpeg сервера не читает: в PNG — профиль (iCCP), гамма (gAMA), цвета основ (cHRM), sRGB и cICP,
// в JPEG — профиль ICC (APP2 «ICC_PROFILE», бывает кусками). WebKit (iPhone, Safari) применяет их и при colorSpaceConversion:
// 'none' — склейка с профилем Adobe RGB или монитора выходила другого цвета, чем у сервера (замер 10.12.2026: PSNR 24–37 вместо
// 40+). Поэтому перед разбором их вырезаем: цвет — как записан в файле, как у сервера. Нашлись — копия без них; нет или файл
// кривой — тот же массив
const PNG_COLOR = new Set(['iCCP', 'gAMA', 'cHRM', 'sRGB', 'cICP']);
const ICC_ID = 'ICC_PROFILE\0';
const latin1 = (u, at, n) => String.fromCharCode(...u.subarray(at, at + n));

function without(u, cut) {
  if (!cut.length) return u;
  const out = new Uint8Array(u.length - cut.reduce((n, [a, b]) => n + b - a, 0));
  let from = 0, to = 0;
  for (const [a, b] of cut) {
    out.set(u.subarray(from, a), to);
    to += a - from;
    from = b;
  }
  out.set(u.subarray(from), to);
  return out;
}

export function plainColor(u, type = sniffType(u)) {
  const cut = [];
  if (type === 'image/png') {
    // Блок: длина (4), имя (4), данные, CRC (4). Цветовые стоят до картинки (IDAT) — дальше не смотрим
    for (let at = 8; at + 12 <= u.length;) {
      const end = at + 12 + (u[at] * 0x1000000 + (u[at + 1] << 16) + (u[at + 2] << 8) + u[at + 3]);
      if (end > u.length) break;
      const name = latin1(u, at + 4, 4);
      if (name === 'IDAT' || name === 'IEND') break;
      if (PNG_COLOR.has(name)) cut.push([at, end]);
      at = end;
    }
  } else if (type === 'image/jpeg') {
    // Сегмент: FF, метка, длина (2, с самой собой). До начала картинки (SOS)
    for (let at = 2; at + 4 <= u.length;) {
      if (u[at] !== 0xff) break;
      const m = u[at + 1];
      // FF подряд — заполнитель; метки без длины (TEM, RSTn) — два байта
      if (m === 0xff) { at++; continue; }
      if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { at += 2; continue; }
      if (m === 0xda || m === 0xd9) break;
      const end = at + 2 + ((u[at + 2] << 8) | u[at + 3]);
      if (end > u.length) break;
      if (m === 0xe2 && latin1(u, at + 4, ICC_ID.length) === ICC_ID) cut.push([at, end]);
      at = end;
    }
  }
  return without(u, cut);
}
