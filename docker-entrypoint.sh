#!/bin/sh
set -e

# 绑定挂载时 data / logs 的属主来自宿主机，这里统一修正后再降权运行
mkdir -p /app/data /app/logs
chown -R app:app /app/data /app/logs 2>/dev/null || true

exec su-exec app "$@"
