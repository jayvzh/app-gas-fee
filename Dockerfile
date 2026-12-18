# ============================================================
# 阶段 1 / 依赖构建
# 只把业务依赖装到 /opt/site-packages；pip / setuptools / wheel
# 这些构建工具留在本阶段，不进最终镜像。
# 关键点：镜像体积是各层累加的，删除文件只会留下 whiteout，
# 不占体积 —— 所以必须「先装、再删、再拷」，而不是「拷完再删」。
# ============================================================
FROM python:3.11-alpine AS builder

# pip 源可通过 --build-arg PIP_INDEX_URL 切换（国内网络可用 https://mirrors.aliyun.com/pypi/simple）
# 注意：PIP_INDEX_URL 需带 /simple 后缀
ARG PIP_INDEX_URL=https://pypi.org/simple

COPY requirements.txt .
RUN pip install --no-cache-dir --index-url "${PIP_INDEX_URL}" \
        --target=/opt/site-packages -r requirements.txt \
    # 基础镜像自带系统时区库 /usr/share/zoneinfo，pip 版 tzdata 冗余，删掉省 2.8MB
    && rm -rf /opt/site-packages/tzdata*

# ============================================================
# 阶段 2 / 运行时裁剪
# 只保留解释器 + 标准库，删掉用不到的 pip / ensurepip / 测试集 /
# IDLE / Tk / lib2to3 / distutils / pydoc 数据
# ============================================================
FROM python:3.11-alpine AS runtime

RUN rm -rf \
        /usr/local/lib/python3.11/site-packages \
        /usr/local/lib/python3.11/ensurepip \
        /usr/local/lib/python3.11/test \
        /usr/local/lib/python3.11/idlelib \
        /usr/local/lib/python3.11/tkinter \
        /usr/local/lib/python3.11/lib2to3 \
        /usr/local/lib/python3.11/distutils \
        /usr/local/lib/python3.11/pydoc_data \
        /usr/local/lib/pkgconfig \
        /usr/local/bin/2to3* /usr/local/bin/idle* /usr/local/bin/pydoc* \
        /usr/local/bin/pip* /usr/local/bin/wheel /usr/local/bin/flask /usr/local/bin/gunicorn*

# ============================================================
# 阶段 3 / 最终镜像
# alpine 底座 + 裁剪过的 Python 3.11 运行时
# ============================================================
FROM alpine:3.25

# apk 源可通过 --build-arg APK_REPO 切换（国内网络可用 https://mirrors.aliyun.com/alpine）
ARG APK_REPO=https://cdn.alpinelinux.org

# 运行时依赖与标准库扩展模块一一对应：
#   libffi(ctypes) openssl(ssl,hashlib) sqlite-libs(sqlite3)
#   libbz2(_bz2) xz-libs(_lzma) zlib(_zlib)
# tzdata: 供 TZ=Asia/Shanghai 生效；su-exec: 以 root 修正挂载目录属主后降权运行
RUN sed -i "s|https://dl-cdn.alpinelinux.org|${APK_REPO}|g; s|https://cdn.alpinelinux.org|${APK_REPO}|g" /etc/apk/repositories \
    && apk add --no-cache libffi openssl sqlite-libs libbz2 xz-libs zlib su-exec tzdata

COPY --from=runtime /usr/local/bin/python3.11 /usr/local/bin/python3.11
COPY --from=runtime /usr/local/lib/libpython3.11.so.1.0 /usr/local/lib/libpython3.11.so.1.0
COPY --from=runtime /usr/local/lib/python3.11 /usr/local/lib/python3.11
COPY --from=builder /opt/site-packages /usr/local/lib/python3.11/site-packages
COPY --from=builder /opt/site-packages/bin /usr/local/bin

RUN ln -sf python3.11 /usr/local/bin/python3 \
    && ln -sf python3.11 /usr/local/bin/python \
    && ln -sf libpython3.11.so.1.0 /usr/local/lib/libpython3.11.so \
    && addgroup -S app && adduser -S -G app app

WORKDIR /app

COPY app.py calculator.py database.py ./
COPY static ./static
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh \
    && mkdir -p /app/data /app/logs \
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
