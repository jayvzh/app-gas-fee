# 燃气费用统计

自托管的家庭燃气费用统计工具。录入燃气表余额与充值金额，自动按自然日切分并精确分摊每日消耗。

- **后端**：Python 3.11 + Flask（gunicorn）
- **数据库**：SQLite 单文件（`data/app.db`），WAL 模式
- **前端**：原生 HTML / CSS / JavaScript，无框架、无构建步骤、无 CDN 依赖
- **部署**：单个 Docker 容器，`docker compose up -d` 即可

本项目复刻自秒哒在线生成的微信小程序 `app-gas-fee-miaoda`，保留其核心算法与交互语义，
并把「小程序 + Supabase」改造为「Web + SQLite 单文件」，从而：

| 秒哒小程序版 | 本项目 |
|---|---|
| Taro + React + Tailwind + Supabase(PG) 全家桶 | Flask + SQLite 单文件，镜像约 57MB，无外部数据库 |
| 全量记录下发到客户端计算 | 服务端计算，响应按点数上限自动降采样 |
| CSV 文件导入导出因小程序限制不可用 | 浏览器原生下载 + 文件/粘贴导入，带冲突策略 |
| 设置存在本地 Storage，多设备不一致 | 设置入库，多设备一致 |
| 示例数据靠日期硬编码嗅探识别 | config 标记位识别 |
| anon key 公开读写 | 可选访问口令（设环境变量即开启，默认免登录） |

---

## 快速开始

### Docker Compose（推荐）

```bash
git clone https://github.com/<you>/app-gas-fee.git
cd app-gas-fee
docker compose up -d
```

访问 <http://localhost:8899>

首次启动会自动创建数据库并写入 12 条示例数据，用于直观查看图表效果。
添加第一条真实记录时，示例数据会自动移除。

> `docker-compose.yml` 默认拉取 Docker Hub 上的 `jayvzh/gas-fee:latest`。
> 想用本地源码构建，改用 `docker compose build && docker compose up -d`。

### 本地运行

```bash
pip install -r requirements.txt
python app.py          # http://localhost:8899
```

### 启用访问口令

默认完全免登录。暴露到公网时建议在 `docker-compose.yml` 中开启：

```yaml
    environment:
      - TZ=Asia/Shanghai
      - AUTH_TOKEN=your-secret-token
```

开启后前端会弹出口令输入框，凭据存于浏览器 localStorage，所有 `/api/*` 请求携带 `X-Token` 头。
`/api/health` 与 `/api/auth-status` 始终免鉴权（供 Docker 健康检查使用）。

---

## 打包与发布到 Docker Hub

镜像名 `jayvzh/gas-fee`（Docker Hub 仓库名必须全小写）。

### 1. 登录

```bash
docker login -u jayvzh
# 密码处粘贴 Docker Hub 的 Access Token（Settings → Personal access tokens），不是账号密码
```

### 2. 构建并推送

镜像采用三阶段构建：`builder` 只装业务依赖、`runtime` 裁剪掉用不到的 pip / 测试集 / IDLE / Tk，
最终镜像以 `alpine:3.25` 为底座只拷贝裁剪后的 Python 3.11 运行时（57MB，原单阶段方案为 110MB）。
注意镜像体积是各层累加的，删文件不会减小体积——必须「先删后拷」。

最简单，只推当前架构（amd64）：

```bash
docker build -t jayvzh/gas-fee:latest .
docker push jayvzh/gas-fee:latest
```

同时打版本标签（推荐，便于回滚）：

```bash
docker build -t jayvzh/gas-fee:latest -t jayvzh/gas-fee:v1.0.0 .
docker push jayvzh/gas-fee:latest
docker push jayvzh/gas-fee:v1.0.0
```

多架构（amd64 + arm64，NAS / 树莓派 / ARM 服务器可直接拉取）：

```bash
docker buildx create --use        # 首次执行，初始化 buildx
docker buildx build --platform linux/amd64,linux/arm64 \
  -t jayvzh/gas-fee:latest \
  -t jayvzh/gas-fee:v1.0.0 \
  --push .
```

#### 构建时走代理 / 国内镜像源

Docker 客户端在 `~/.docker/config.json` 里配置了 `proxies.default` 时，代理会被注入到构建容器里。
如果代理对 `cdn.alpinelinux.org` 或 `pypi.org` 的 HTTPS 握手做了拦截，`apk` 会报
`TLS: unspecified error`，进而出现 `su-exec (no such package)` 之类的误导性错误。

三种处理方式，任选其一：

```bash
# 方式一：让这两个域名直连（推荐，改一次长期生效）
# 编辑 ~/.docker/config.json，把以下域名追加到 proxies.default.noProxy
# cdn.alpinelinux.org,pypi.org,files.pythonhosted.org

# 方式二：换用国内镜像源
docker build \
  --build-arg APK_REPO=https://mirrors.aliyun.com/alpine \
  --build-arg PIP_INDEX_URL=https://pypi.tuna.tsinghua.edu.cn/simple \
  -t jayvzh/gas-fee:latest .

# 方式三：本次构建完全绕过代理
docker build --build-arg http_proxy= --build-arg https_proxy= \
  -t jayvzh/gas-fee:latest .
```

### 3. 拉取部署

**Docker Compose（推荐）**——把仓库里的 `docker-compose.yml` 放到任意空目录即可：

```bash
mkdir -p gas-fee && cd gas-fee
curl -O https://raw.githubusercontent.com/<you>/app-gas-fee/main/docker-compose.yml

docker compose pull
docker compose up -d
docker compose logs -f
```

**docker run**：

```bash
docker run -d --name gas-fee \
  --restart unless-stopped \
  -p 8899:8899 \
  -v ./data:/app/data \
  -v ./logs:/app/logs \
  -e TZ=Asia/Shanghai \
  -e AUTH_TOKEN=your-secret-token \
  --log-driver json-file --log-opt max-size=10m --log-opt max-file=3 \
  jayvzh/gas-fee:latest
```

### 4. 运维

```bash
docker compose ps                          # 状态与健康检查
docker compose logs -f gas-fee             # 实时日志
docker compose restart                     # 重启
docker compose down                       # 停止（数据在 ./data，不会丢）
docker compose pull && docker compose up -d   # 升级到最新版
```

### 注意事项

- `AUTH_TOKEN` 一旦设置，访问界面需要输入该口令；不设置则完全免登录
- `./data` 是 SQLite 数据库所在目录，备份直接复制整个目录即可
- 镜像内以非 root 用户 `app` 运行，entrypoint 会自动修正挂载目录属主，无需额外 chmod
- `docker-compose.yml` 中的镜像名可用环境变量覆盖：`GAS_FEE_IMAGE=你的镜像:标签 docker compose up -d`
- `pull_policy` 默认 `missing`（本地没有镜像才拉取）；想强制拉最新版用 `GAS_FEE_PULL_POLICY=always`

---

## 功能

- **统计摘要**：区间总消耗、日均消耗、最高单日、记录条数、覆盖天数与非完整日天数
- **柱状图**：SVG 自绘，蓝=完整日、橙=非完整日、紫=一天多次记录；Y 轴自动贴合数据峰值，点击柱子查看当日区间切片
- **范围切换**：近 7 / 30 / 90 天、本月、全部；数据点过多时自动按周或月聚合
- **记录管理**：新增、编辑、删除（二次确认），列表分页，展示每条记录距上一条的区间时长与消耗
- **数据管理**：导出 CSV（带 BOM，Excel 兼容）/ 导出 JSON 备份 / 导入（文件或粘贴，冲突可选跳过或覆盖）/ 清空全部 / 清理指定日期之前的记录
- **异常提示**：负消耗或时间跨度异常的区间不会静默丢弃，首页横幅提示数量并可查看明细
- **月度汇总**：按自然月汇总的消耗趋势
- **参数设置**：Y 轴默认上限、默认显示范围、每页条数（默认 5 条）、数据保留天数

---

## 计算原理

相邻两条记录构成一个「消耗区间」：

```
区间总消耗 C = 前一条.余额 - 后一条.余额 + 后一条.充值金额
每小时费用 H = C / 区间小时数
```

每个区间按自然日（00:00 - 24:00）切片，切片费用 = 切片小时数 × H，同一天的多个切片累加。

- 区间跨度 ≤ 0 或总消耗 < 0 的记录对会被丢弃（异常数据），并在首页横幅提示异常区间数量与明细
- 首日、末日永远视为「非完整日」；中间覆盖满 24 小时的日期为「完整日」
- 少于 2 条记录时不进行计算

时区以 `APP_TZ`（默认 `Asia/Shanghai`）为准，自然日切分使用本地时间。

---

## 数据库设计与防膨胀策略

### 数据表

```sql
gas_records(id, ts, dt, balance, top_up, created_at)   -- 唯一业务表
config(key, value)                                     -- 参数 + 示例数据标记
monthly_cost(month, cost, days, records, updated_at)   -- 月度汇总，永不超过 12 行/年
```

日粒度费用**不做物化缓存**，每次按需实时计算：数据量极小（一条记录约 60 字节），
换来的是「编辑 / 导入后结果必然一致」，也避免了一张额外的增长表。

### 五层防护

| 层 | 措施 |
|---|---|
| 文件层 | 建库即开 `auto_vacuum=INCREMENTAL`；WAL + `synchronous=NORMAL` + `busy_timeout=5000`；每日维护执行 `wal_checkpoint(TRUNCATE)` → `incremental_vacuum` → 每月一次 `VACUUM` |
| 响应层 | 图表点数上限 400，超出自动按周（≤7.7 年）/ 月聚合，响应体恒定；列表 `limit` ≤ 500；导入行数 ≤ 10000；请求体 ≤ 4MB |
| 日志层 | 应用日志轮转（单文件 5MB × 3 = 20MB 硬上限）；werkzeug 访问日志降级；compose 中 `json-file` 限制为 10MB × 3 |
| 保留层 | 原始记录默认**永久保留**（燃气数据稀疏，约 12 条/年，几十年也只占几百 KB）；可配置保留天数，开启后每日清理并回收空间 |
| 导入层 | 行数与请求体上限、时间戳合法性校验、时间点唯一约束、冲突按策略处理 |

数据库体积可通过 `/api/health` 的 `db_size` 字段随时观测。

---

## API

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/health` | 健康检查（免鉴权），返回数据库体积与记录数 |
| GET | `/api/auth-status` | 是否需要访问口令（免鉴权） |
| GET | `/api/stats?range=` | 区间统计摘要 |
| GET | `/api/daily-costs?range=` | 每日费用序列（自动降采样，返回 `granularity`） |
| GET | `/api/day-detail?date=` | 某一天的区间切片与原始记录 |
| GET | `/api/monthly-costs?months=` | 月度汇总 |
| GET | `/api/records?limit=&offset=` | 记录分页（含区间消耗信息） |
| POST | `/api/records` | 新增记录 |
| PUT | `/api/records/<id>` | 修改记录 |
| DELETE | `/api/records/<id>` | 删除记录 |
| POST | `/api/records/clear` | 清空全部记录 |
| POST | `/api/records/purge` | 清理指定日期之前的记录，`{"before": "YYYY-MM-DD"}` |
| POST | `/api/records/sample` | 载入示例数据（仅空库可用） |
| GET | `/api/export.csv` / `/api/export.json` | 导出 |
| POST | `/api/import` | 导入，`{"csv": "...", "conflict": "skip\|overwrite"}` |
| GET/PUT | `/api/config` | 读取 / 修改参数 |

`range` 取值：`7d` / `30d` / `90d` / `365d` / `month` / `all`。
除 `month`（当前自然月）外，区间以**最后一条记录的日期**为终点向前推。

---

## 环境变量

| 变量 | 默认值 | 说明 |
|---|---|---|
| `PORT` | `8899` | 监听端口 |
| `TZ` | `Asia/Shanghai` | 容器时区 |
| `APP_TZ` | `Asia/Shanghai` | 自然日切分使用的时区 |
| `AUTH_TOKEN` | 空 | 设置后启用访问口令 |
| `DATA_DIR` | `./data` | 数据库目录 |
| `DB_PATH` | `./data/app.db` | 数据库文件路径 |
| `LOG_DIR` | `./logs` | 日志目录 |
| `LOG_LEVEL` | `INFO` | 日志级别 |
| `MAX_CHART_POINTS` | `400` | 图表最大点数，超出自动聚合 |
| `MAX_IMPORT_ROWS` | `10000` | 单次导入行数上限 |

---

## 数据备份与恢复

数据库就是一个文件，直接复制即可：

```bash
# 备份
cp data/app.db data/app.db.bak

# 恢复
cp data/app.db.bak data/app.db && docker compose restart
```

也可以用应用自带的导出功能：设置 → 导出 CSV / 导出 JSON 备份，导入时选「覆盖已有」。

---

## 目录结构

```
app-gas-fee/
├─ app.py                  # Flask 入口、路由、鉴权、启动
├─ calculator.py           # 计算引擎（纯函数，可单测）
├─ database.py             # 连接、建表、配置 KV、维护任务
├─ static/
│  ├─ index.html
│  ├─ app.js
│  └─ style.css
├─ tests/test_calculator.py
├─ data/                   # SQLite（挂载持久化）
├─ logs/                   # 日志（挂载持久化）
├─ Dockerfile
├─ docker-compose.yml
├─ docker-entrypoint.sh
└─ requirements.txt
```

## 开发与测试

```bash
pip install pytest
python -m pytest tests/ -v
```

计算引擎为纯函数实现，测试覆盖了秒哒版 README 中的示例场景、跨月切分、
异常区间丢弃、完整日判定、周/月聚合与统计摘要。
