# 燃气费记录

自托管的家庭燃气费用记录统计工具。录入燃气表余额与充值金额，自动按自然日切分并精确分摊每日消耗，通过 Web 界面查看图表、管理记录与导入导出数据。

- **后端**：Python 3.11 + Flask + gunicorn
- **数据库**：SQLite 单文件，WAL 模式，无外部数据库
- **前端**：原生 HTML / CSS / JavaScript，无框架、无构建步骤、无 CDN 依赖
- **部署**：单个 Docker 容器，镜像约 57MB（amd64 / arm64）

***

## 快速开始

### 部署（Docker Compose）

新建目录，把下面内容存成 `docker-compose.yml`：

```yaml
services:
  gas-fee:
    image: jayvzh/gas-fee:latest
    container_name: gas-fee
    restart: unless-stopped

    ports:
      - "8899:8899"          # 端口被占用就改成 "9000:8899"

    volumes:
      - ./data:/app/data     # SQLite 数据库，备份直接复制这个目录
      - ./logs:/app/logs

    environment:
      - TZ=Asia/Shanghai
      # - AUTH_TOKEN=your-secret-token   # 取消注释即开启访问口令

    logging:
      driver: json-file
      options: {max-size: "50m", max-file: "3"}
```

```bash
docker compose up -d
```

访问 `http://<服务器IP>:8899`。镜像自带健康检查，容器就绪后状态显示 `(healthy)`。

首次启动会写入 12 条示例数据，添加第一条真实记录时自动移除。
改端口 / 口令 / 数据目录直接编辑上面的 compose 文件；升级镜像用 `docker compose pull && docker compose up -d`。

***

## 功能

- **统计摘要**：区间总消耗、日均消耗、最高单日、记录条数、覆盖天数与非完整日天数
- **柱状图**：SVG 自绘，蓝=完整日、橙=非完整日、紫=一天多次记录；Y 轴自动贴合数据峰值，点击柱子查看当日区间切片
- **范围切换**：近 7 / 30 / 90 天、本月、全部；数据点过多时自动按周或月聚合
- **记录管理**：新增、编辑、删除（二次确认），列表分页，展示每条记录距上一条的区间时长与消耗
- **数据管理**：导出 CSV（带 BOM，Excel 兼容）/ 复制导入文本 / 导入（文件或粘贴，冲突可选跳过或覆盖）/ 清空全部 / 清理指定日期之前的记录
- **异常提示**：负消耗或时间跨度异常的区间不会静默丢弃，首页横幅提示数量并可查看明细
- **月度汇总**：按自然月汇总的消耗趋势
- **参数设置**：Y 轴默认上限、默认显示范围、每页条数（默认 5 条）、数据保留天数

***

## 数据与配置

### 备份与恢复

数据库就是一个文件，直接复制即可：

```bash
cp data/app.db data/app.db.bak                  # 备份
cp data/app.db.bak data/app.db && docker compose restart   # 恢复
```

也可以用界面里的导出功能：设置 → 导出 CSV / 复制导入文本，导入时选「覆盖已有」。

### 环境变量

| 变量                 | 默认值             | 说明            |
| ------------------ | --------------- | ------------- |
| `PORT`             | `8899`          | 监听端口          |
| `TZ`               | `Asia/Shanghai` | 容器时区          |
| `APP_TZ`           | `Asia/Shanghai` | 自然日切分使用的时区    |
| `AUTH_TOKEN`       | 空               | 设置后启用访问口令     |
| `DATA_DIR`         | `./data`        | 数据库目录         |
| `DB_PATH`          | `./data/app.db` | 数据库文件路径       |
| `LOG_DIR`          | `./logs`        | 日志目录          |
| `LOG_LEVEL`        | `INFO`          | 日志级别          |
| `MAX_CHART_POINTS` | `400`           | 图表最大点数，超出自动聚合 |
| `MAX_IMPORT_ROWS`  | `10000`         | 单次导入行数上限      |

***

## API

| 方法      | 路径                            | 说明                                                 |
| ------- | ----------------------------- | -------------------------------------------------- |
| GET     | `/api/health`                 | 健康检查（免鉴权），返回数据库体积与记录数                              |
| GET     | `/api/auth-status`            | 是否需要访问口令（免鉴权）                                      |
| GET     | `/api/stats?range=`           | 区间统计摘要                                             |
| GET     | `/api/daily-costs?range=`     | 每日费用序列（自动降采样，返回 `granularity`）                     |
| GET     | `/api/day-detail?date=`       | 某一天的区间切片与原始记录                                      |
| GET     | `/api/monthly-costs?months=`  | 月度汇总                                               |
| GET     | `/api/records?limit=&offset=` | 记录分页（含区间消耗信息）                                      |
| POST    | `/api/records`                | 新增记录                                               |
| PUT     | `/api/records/<id>`           | 修改记录                                               |
| DELETE  | `/api/records/<id>`           | 删除记录                                               |
| POST    | `/api/records/clear`          | 清空全部记录                                             |
| POST    | `/api/records/purge`          | 清理指定日期之前的记录，`{"before": "YYYY-MM-DD"}`             |
| POST    | `/api/records/sample`         | 载入示例数据（仅空库可用）                                      |
| GET     | `/api/export.csv`             | 导出 CSV（复制导入文本也使用此接口）                               |
| POST    | `/api/import`                 | 导入，`{"csv": "...", "conflict": "skip\|overwrite"}` |
| GET/PUT | `/api/config`                 | 读取 / 修改参数                                          |

`range` 取值：`7d` / `30d` / `90d` / `365d` / `month` / `all`。
除 `month`（当前自然月）外，区间以**最后一条记录的日期**为终点向前推。

***

## 实现说明

### 计算原理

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

### 数据库设计

```sql
gas_records(id, ts, dt, balance, top_up, created_at)   -- 唯一业务表
config(key, value)                                     -- 参数 + 示例数据标记
monthly_cost(month, cost, days, records, updated_at)   -- 月度汇总，永不超过 12 行/年
```

日粒度费用不做物化缓存，每次按需实时计算：编辑 / 导入后结果必然一致，也省掉一张增长表。
体积控制：建库即开 `auto_vacuum`，WAL + `synchronous=NORMAL`，每日维护做 checkpoint 与增量回收，每月一次 `VACUUM`；
响应层限制图表最多 400 点（超出按周 / 月聚合）、列表 `limit` ≤ 500、导入 ≤ 10000 行。
原始记录默认永久保留（燃气数据稀疏，约 12 条/年，几十年也只有几百 KB），也可配置保留天数定期清理。

***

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
├─ logs/                   # 挂载持久化
├─ Dockerfile
├─ docker-compose.yml
├─ docker-entrypoint.sh
└─ requirements.txt
```

## 开发与测试

本地运行：

```bash
pip install -r requirements.txt
python app.py          # http://localhost:8899
```

测试：

```bash
pip install pytest
python -m pytest tests/ -v
```

计算引擎为纯函数实现，测试覆盖跨月切分、异常区间丢弃、完整日判定、周 / 月聚合与统计摘要。
