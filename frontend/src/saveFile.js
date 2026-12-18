// Файл из ответа сервера — на диск человека. Ссылкой <a download> ошибка пришла бы испорченным файлом, а ожидания не было бы
// видно, поэтому сами ждём ответ и отдаём файл, когда он целиком готов (копии: SettingsModal, BackupCopies)
export const fileNameOf = (res, fallback = 'mimikin-backup.zip') => /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(res.headers.get('content-disposition') || '')?.[1] || fallback;

export async function saveResponse(res, fallback) {
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement('a'), { href: url, download: decodeURIComponent(fileNameOf(res, fallback)) });
  document.body.append(a);
  a.click();
  a.remove();
  // Браузер забирает файл не сразу: адрес освобождаем позже
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
