FROM python:3.11-alpine

WORKDIR /app

# tzdata: 供 TZ=Asia/Shanghai 生效；su-exec: 以 root 修正挂载目录属主后降权运行
RUN apk add --no-cache tzdata su-exec

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app.py calculator.py database.py ./
COPY static ./static
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh

RUN addgroup -S app && adduser -S -G app app \
    && mkdir -p data logs \
    && chown -R app:app /app

ENV TZ=Asia/Shanghai \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PORT=8899

EXPOSE 8899

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD python -c "import urllib.request;urllib.request.urlopen('http://localhost:8899/api/health')" || exit 1

ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
# 不开启 gunicorn 访问日志，避免容器 stdout 被高频请求刷爆（日志由应用自身轮转）
CMD ["gunicorn", "-b", "0.0.0.0:8899", "--workers", "1", "--threads", "4", "--timeout", "60", "app:app"]
