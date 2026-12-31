# Модели для службы распознавания — при сборке образа, с проверкой SHA256 (подменённый файл сборку остановит).
# PaddleOCR v6 small (поиск и чтение строк, Apache-2.0) — те же файлы и хэши, что в rapidocr 3.10.0.
# manga-ocr (kha-white/manga-ocr-base, Apache-2.0) в ONNX — mayocream/manga-ocr-onnx на закреплённой версии;
# сжимаем в int8: 440 МБ → 111 МБ, а читает так же (19 из 19 подписей эталона).
# Веса двух моделей чтения строк (rec и judge) храним в половинной точности: 101 МБ → 51 МБ (lighten)
import hashlib
import http.client
import os
import sys
import time
import urllib.request

PADDLE = 'https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx/PP-OCRv6'
MANGA = 'https://huggingface.co/mayocream/manga-ocr-onnx/resolve/24b12778d85800835e2ca409236de281b8ab7b9f'
FILES = [
    (f'{PADDLE}/det/PP-OCRv6_det_small.onnx', 'paddle/det.onnx', '090f04abcd9d9a7498bc4ebf677e4cb9bdce1fe4197ddb7e529f1ef44e1ff94f'),
    (f'{PADDLE}/rec/PP-OCRv6_rec_small.onnx', 'paddle/rec.onnx', '6f327246b50388f3c176ae304bd95767ea6dc0c9ae92153ef8cbe210b3c14884'),
    # «Третий судья» для спорных подписей: PP-OCRv5 server читает цифры пиксельных шрифтов лучше всех (проба:
    # 72 даты из 77 на карточках персонажей — сам, остальные сходятся голосованием), но медленнее — зовём его только
    # там, где двое первых не сошлись
    (f'https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx/PP-OCRv5/rec/ch_PP-OCRv5_rec_server.onnx', 'paddle/judge.onnx',
     'e09385400eaaaef34ceff54aeb7c4f0f1fe014c27fa8b9905d4709b65746562a'),
    (f'{MANGA}/encoder_model.onnx', 'manga/encoder.fp32.onnx', '15fa8155fe9bc1a7d25d9bb353debaa4def033d0174e907dbd2dd6d995def85f'),
    (f'{MANGA}/decoder_model.onnx', 'manga/decoder.fp32.onnx', 'ef7765261e9d1cdc34d89356986c2bbc2a082897f753a89605ae80fdfa61f5e8'),
    (f'{MANGA}/vocab.txt', 'manga/vocab.txt', '5cb5c5586d98a2f331d9f8828e4586479b0611bfba5d8c3b6dadffc84d6a36a3'),
]


def fetch(url, dest, sha):
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    h = hashlib.sha256()
    with urllib.request.urlopen(url, timeout=120) as r, open(dest + '.part', 'wb') as f:
        while True:
            chunk = r.read(1 << 20)
            if not chunk:
                break
            h.update(chunk)
            f.write(chunk)
    if h.hexdigest() != sha:
        os.remove(dest + '.part')
        sys.exit(f'{url}: SHA256 {h.hexdigest()} ≠ {sha}')
    os.replace(dest + '.part', dest)


# Сайт моделей рвёт соединение (RemoteDisconnected), и сборка падала целиком: ещё попытки с паузой.
# Неверный хэш не повторяем — sys.exit выходит сразу
def fetch_retry(url, dest, sha, tries=4):
    for n in range(1, tries + 1):
        try:
            return fetch(url, dest, sha)
        # Обрыв посреди файла — IncompleteRead (HTTPException), а не OSError
        except (OSError, http.client.HTTPException) as e:
            if n == tries:
                raise
            print(f'retry {n} {url}: {e}', flush=True)
            time.sleep(10 * n)


# Денормалы — веса мельче 1e-38, в judge таких четверть, в det десятая часть. На ответ они не влияют, а процессор считает их в разы
# дольше обычных чисел — обнуляем: поиск строк быстрее втрое, строка у judge — раз в пятнадцать.
# half — веса ещё и в половинной точности: файл вдвое меньше, а считает onnxruntime, как раньше, в fp32, потому что первым делом граф
# приводит их обратно. Для поиска строк (det) не годится: его рамки от этого сдвигаются до 4 px
def lighten(path, half):
    import numpy as np
    import onnx
    model = onnx.load(path)
    casts = []
    for t in model.graph.initializer:
        if t.data_type != onnx.TensorProto.FLOAT:
            continue
        name, weights = t.name, onnx.numpy_helper.to_array(t).copy()
        weights[np.abs(weights) < np.finfo(np.float32).tiny] = 0
        # Мелочь места не занимает, а что не влезает в fp16, остаётся как есть
        if half and weights.size >= 256 and np.abs(weights).max() <= np.finfo(np.float16).max:
            name, weights = f'{name}_f16', weights.astype(np.float16)
            casts.append(onnx.helper.make_node('Cast', [name], [t.name], to=onnx.TensorProto.FLOAT))
        t.CopyFrom(onnx.numpy_helper.from_array(weights, name))
    nodes = casts + list(model.graph.node)
    del model.graph.node[:]
    model.graph.node.extend(nodes)
    onnx.checker.check_model(model)
    onnx.save(model, path)


def main(root):
    for url, name, sha in FILES:
        fetch_retry(url, os.path.join(root, name), sha)
        print('ok', name, flush=True)
    from onnxruntime.quantization import QuantType, quantize_dynamic
    for part in ('encoder', 'decoder'):
        src = os.path.join(root, 'manga', f'{part}.fp32.onnx')
        quantize_dynamic(src, os.path.join(root, 'manga', f'{part}.onnx'), weight_type=QuantType.QUInt8)
        os.remove(src)
        print('int8', part, flush=True)
    for part in ('det', 'rec', 'judge'):
        lighten(os.path.join(root, 'paddle', f'{part}.onnx'), half=part != 'det')
        print('light', part, flush=True)


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else '/models')
