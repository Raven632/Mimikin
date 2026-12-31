# Служба распознавания текста на картинках (ocr/server.py). Два этапа: модели качаются и сжимаются при сборке
# (onnx нужен только для сжатия — в итоговый образ не попадает), в итоговом — Python, onnxruntime и модели.
# Без PyTorch и без видеокарты: всё на процессоре, x86 и ARM. Основа закреплена по digest (как в Dockerfile сервера): сборка у всех одна
# и та же, и пакеты с моделями не качаются заново оттого, что у python:3.12-slim вышла новая сборка
FROM python:3.12-slim@sha256:df5f432ededef71dda688441d1e57f631b2427541ac6cce5cf65da41745d3f76 AS base

FROM base AS models
RUN pip install --no-cache-dir onnx==1.23.2 onnxruntime==1.30.0
# onnxruntime в сборках для Linux сам шлёт статистику в Microsoft (его Privacy.md) — выключаем и здесь, и в службе
ENV ORT_DISABLE_TELEMETRY=1
COPY fetch_models.py /tmp/fetch_models.py
RUN python /tmp/fetch_models.py /models

FROM base
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 OCR_MODELS=/models
WORKDIR /app
COPY requirements.txt ./
# Убираем то, что служба не загружает: модели rapidocr (она берёт закреплённые из /models) и его движки для видеокарт; у onnxruntime —
# вторую копию движка (модуль для Python носит свою) и инструменты подготовки моделей, а с ними protobuf и flatbuffers; у numpy — тесты
# и f2py. Список сверен с версиями из requirements.txt: обновили пакет — сверить снова. Нужное не пропадёт молча: сборку остановит
# проверка ниже
RUN pip install --no-cache-dir -r requirements.txt \
    && cd /usr/local/lib/python3.12/site-packages \
    && rm -rf rapidocr/models/* rapidocr/inference_engine/pytorch rapidocr/inference_engine/tensorrt \
       onnxruntime/capi/libonnxruntime.so* onnxruntime/transformers onnxruntime/quantization onnxruntime/tools onnxruntime/datasets \
       onnxruntime/backend google protobuf-*.dist-info flatbuffers flatbuffers-*.dist-info numpy/f2py numpy/_pyinstaller \
    && find numpy -type d -name tests -prune -exec rm -rf {} +
COPY --from=models /models /models
# Ниже пакетов и моделей, чтобы из-за этой строки они не ставились заново. MALLOC_ARENA_MAX: каждый запрос — свой поток, и
# у каждого glibc завёл бы свою кучу — выгруженные модели (OCR_IDLE_SECONDS) вернули бы системе меньше
ENV ORT_DISABLE_TELEMETRY=1 MALLOC_ARENA_MAX=1
# Права — явно: COPY берёт их из папки проекта, а скачанный при umask 077 код служба под nobody не прочла бы
COPY --chmod=644 manga.py pipeline.py server.py ./
# Без прав root: службе нужно только читать свои файлы
USER nobody
# Модели служба загружает только с первой картинкой, поэтому негодную модель или пакет должна поймать сборка: рисуем «2026», и найти и
# прочесть его обязаны все четыре модели, а потом и весь разбор — с рамкой и заплаткой. Надпись не во весь кадр: на картинке по размеру
# надписи её «находил» и испорченный поиск строк
RUN python -c "import io, numpy, pipeline, server; from PIL import Image, ImageDraw, ImageFont; \
    img = Image.new('RGB', (400, 300), (30, 30, 60)); ImageDraw.Draw(img).text((200, 150), '2026', font=ImageFont.load_default(40), fill='white'); \
    png = io.BytesIO(); img.save(png, 'PNG'); a = numpy.asarray(img); line = a[140:205, 185:305]; e = server.Engine('/models', 2); \
    label = pipeline.read_boxes(e, png.getvalue(), [[185, 140, 120, 65]])['labels'][0]; \
    read = [e.detect(a)[0][1], e.rec(line)[0], e.judge(line), e.manga(line), label['text']]; assert read == ['2026'] * 5 and label['patch'], read"
EXPOSE 8000
# Через bash, а не python: раз в минуту запускать его ради этого — около 10 минут процессора в сутки. Ответ читаем до конца (без
# grep -q), иначе служба пишет в журнал об обрыве. Свой предел (timeout) — на bash и grep разом: докер по своему пределу убивает
# только bash, и у молчащей службы раз в минуту оставался бы висеть ещё один grep
HEALTHCHECK --interval=1m --timeout=10s --start-period=1m --retries=3 \
    CMD ["timeout", "8", "bash", "-c", "exec 3<>/dev/tcp/127.0.0.1/8000 && printf 'GET /health HTTP/1.0\\r\\n\\r\\n' >&3 && grep '\"ok\": true' <&3 >/dev/null"]
CMD ["python", "server.py"]
