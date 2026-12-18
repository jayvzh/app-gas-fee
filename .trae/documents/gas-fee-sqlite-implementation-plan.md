# 燃气费用统计应用（Flask + SQLite 精简版）实施计划

> 状态：按用户反馈增加子目录隔离，等待批准执行  
> 日期：2026-12-18  
> 来源：用户需求、两轮澄清与隔离目录反馈  
> 模式：deliberate（含可选认证与不可逆删除）  
> 工作区：全部新实现限定在 `gas-fee-flask/`；不修改根目录另一套实现，不执行 Git 写操作

## 1. 摘要

在 `gas-fee-flask/` 新子目录中实现一个可单容器部署的家庭燃气费用统计 H5，与根目录另一套正在构建的应用完全隔离，便于之后独立比较功能、稳定性和资源占用。保留参考应用的核心体验：

- 任意时间记录燃气余额与充值；
- 相邻记录计算消耗，并按自然日、按时间比例分摊；
- 移动端每日柱状图、历史记录、固定底部操作栏；
- 新增、编辑、删除、清空、粘贴/CSV 导入、CSV 导出；
- 图表范围与分页偏好保存在浏览器。

新版使用 Flask、Python 内置 `sqlite3`、原生 HTML/CSS/JavaScript，无前端构建步骤。数据库为挂载在 `/data` 的单个 SQLite 文件，可选单用户密码；历史账务长期保留，不做自动过期删除，改为导出备份、手动按时间清理和显式 `VACUUM`。

`references/` 下的两个项目只作为只读参考，不修改、不复制其运行数据。

## 2. 现状与依据

- 初次探索时根目录只有 README 和 `.gitignore`；用户反馈后，另一套 AI 实现已开始在根目录写入 `app.py`、`database.py`、`calculator.py`、Docker 和前端等文件。本计划不读取、不评价、不覆盖这些并行改动，本应用只写入独立的 `gas-fee-flask/`。
- 参考产品实际是**家庭燃气余额统计**，不是车辆加油油耗。数据只有时间、余额、充值，见 [init.sql](file:///d:/Code/github/app-gas-fee/references/app-gas-fee-miaoda/supabase/init.sql#L1-L11)。
- 首页结构、三种柱色、分页和底部按钮见 [index.tsx](file:///d:/Code/github/app-gas-fee/references/app-gas-fee-miaoda/src/pages/index/index.tsx#L161-L357)；新增表单见 [add-record/index.tsx](file:///d:/Code/github/app-gas-fee/references/app-gas-fee-miaoda/src/pages/add-record/index.tsx#L149-L250)。
- 核心公式和跨天切分见 [gasCalculator.ts](file:///d:/Code/github/app-gas-fee/references/app-gas-fee-miaoda/src/utils/gasCalculator.ts#L21-L179)：
  - `区间消耗 = 上一条余额 - 下一条余额 + 下一条充值`；
  - 第一条记录的 `top_up` 不参与区间；
  - 区间费用按各日覆盖秒数比例分摊；
  - 负数消耗区间在参考版中被静默跳过。
- 参考设置页包含全部/近 7 天/近 30 天/本月、每日费用上限和每页 10/20/30 条，见 [settings/index.tsx](file:///d:/Code/github/app-gas-fee/references/app-gas-fee-miaoda/src/pages/settings/index.tsx#L378-L488)。
- PhicommM1 的可借鉴点是 SQLite WAL、5 秒锁等待、时间索引、参数化 SQL、Docker 数据卷、健康检查和日志轮转，见 [PhicommM1Server.py](file:///d:/Code/github/app-gas-fee/references/PhicommM1_Server/PhicommM1Server.py#L40-L88) 和 [docker-compose.yml](file:///d:/Code/github/app-gas-fee/references/PhicommM1_Server/docker-compose.yml#L1-L25)。
- 其“7 天保留期 + 每小时删除 + 启动去重后 VACUUM”面向高频传感器，不适合直接用于账务记录，见 [PhicommM1Server.py](file:///d:/Code/github/app-gas-fee/references/PhicommM1_Server/PhicommM1Server.py#L158-L217)。

## 3. 已确认决策与假设

1. 技术栈：Flask + SQLite + 原生 JS/CSS。
2. 数据策略：长期保留，不自动删除；提供 CSV 导出、手动清理和手动压缩。
3. 访问控制：`APP_PASSWORD` 为空时免登录；配置后启用单用户密码登录。
4. 工作区：按用户最新要求改为 `gas-fee-flask/` 子目录；根目录现有文件、根 README 和根 `.gitignore` 均不修改。之前“当前 master 直接实现”的选择由该新要求取代。
5. 业务时区固定为 UTC+8，日期时间按用户填写的本地挂钟时间保存，避免 `Date` 解析 `YYYY-MM-DD` 时产生 UTC 日期偏移。Docker 同时设置 `TZ=Asia/Shanghai` 供日志使用。
6. 时间字段保留到秒：新表单只输入到分钟，秒数记为 `00`；导入带秒或时区的历史 ISO 数据时转换为 UTC+8 并保留秒，避免丢失原有时间精度。
7. 金额以“分”为单位写入 SQLite；接口和 CSV 中的金额使用两位小数，计算过程使用精确分数，不使用 JavaScript 浮点累计金额。
8. 近 7/30 天以**最新记录日期**为终点，与参考版一致；“本月”调整为**本月 1 日至今天**，不生成未来日期的零费用柱。全部范围从首条记录日期到末条记录日期。
9. 负数消耗仍不参与费用分摊，但必须在首页显示异常区间警告，不再静默忽略。
10. 不迁移 Supabase 连接、匿名密钥或示例数据；历史数据通过 CSV/粘贴文本导入。
11. 本应用是单用户工具，不实现注册、多用户、车辆隔离、票据照片、小程序端和自动归档。
12. 应用自身不提供 HTTPS、验证码或登录限流；直接暴露公网时应在反向代理配置 TLS 与限流，并使用强密码。

## 4. 验收标准

- **AC-1 记录管理**：可新增、查看、编辑、删除记录；时间、余额、充值校验有效，重复时间返回明确的 409 提示，提交期间按钮禁用。
- **AC-2 计算正确**：跨天、跨月、充值、同日多条、首尾日和完整日场景均有自动化测试；金额按分舍入，负消耗产生警告且不计入费用。
- **AC-3 图表与列表**：三种柱色优先级为“同日多条紫色 > 完整日蓝色 > 非完整日橙色”；图表可横向滚动并定位最新日期，历史列表支持 10/20/30 条分页。
- **AC-4 导入导出**：可下载带 `datetime,balance,top_up` 表头的 UTF-8 CSV；可上传 CSV 或粘贴文本，先预览再提交；重复时间跳过且不覆盖原记录，非法行明确报行号且整批不写入。
- **AC-5 数据清理**：清空前二次确认；可清空全部，也可删除指定时间之前的记录；删除后返回实际条数，未确认请求被拒绝；`VACUUM` 只能由显式管理操作触发。
- **AC-6 可选认证**：未配置密码时所有功能可用；配置后未登录访问数据 API 返回 401，正确密码可登录并退出，错误密码被拒绝，健康检查和登录状态接口保持公开。
- **AC-7 部署可靠**：Compose 单容器启动，数据库位于 `/data` 并持久化；健康检查通过，容器重启后记录仍在；stdout 日志限制为 10 MB × 3。
- **AC-8 移动端可用**：390px 宽视口无横向页面溢出，图表自身可横向滚动；桌面端内容居中并限制最大宽度，不依赖外部 CDN。

## 5. 方案比较与 ADR

### Option A：Flask + 本地原生单页应用（采用）

- 后端只依赖 Flask 与 Waitress，数据库使用 Python 内置 `sqlite3`；前端无 Node 构建。
- 优点：镜像小、首屏快、运维简单，符合低频个人工具和用户选择。
- 缺点：复杂交互需要直接操作 DOM，前端没有组件化约束。

### Option B：Flask + Jinja/Vue 服务端页面

- 类似 PhicommM1 的模板加 Vue/ECharts 方式。
- 优点：服务端首屏直接输出，图表能力完整。
- 缺点：要额外引入 Vue/ECharts 静态依赖或 CDN；本应用图表简单，依赖收益低，且交互仍需单独组织。

### Option C：FastAPI + React/Vite

- 优点：接口类型和组件生态更完整。
- 缺点：增加 Node 构建链、更多依赖和前后端工程结构，对当前单表工具过重。

### ADR

采用 **Option A**。决定性因素是用户明确选择 Flask + 原生前端，以及“更精简、Docker 部署、快速打开”的目标。接受原生 JS 在大型交互下可维护性较弱的代价，通过按路由拆分渲染函数、统一 API 封装和转义动态文本控制复杂度。

## 6. 文件与具体改动

### 6.1 新增后端

#### [app.py](file:///d:/Code/github/app-gas-fee/gas-fee-flask/app.py)

实现应用工厂 `create_app(test_config=None)`，并作为 Waitress 入口：

- 从环境读取：
  - `DB_PATH`：本地默认 `data/gas.db`，容器为 `/data/gas.db`；
  - `APP_PASSWORD`：默认空；
  - `SECRET_KEY`：启用密码时必须提供至少 32 字符的随机值，否则启动失败；
  - `COOKIE_SECURE`：默认 `0`，HTTPS 部署时设为 `1`。
- 启动时初始化数据库，再注册请求处理；统一 JSON 错误响应，不向前端返回堆栈。
- 每个请求限制 `MAX_CONTENT_LENGTH=2 MB`，超限返回 413。
- 会话 Cookie 设置 `HttpOnly`、`SameSite=Lax`，有效期 7 天；不开放 CORS，写操作只接受 JSON。
- 使用 `hmac.compare_digest` 比较密码。除 `/api/health`、`/api/auth/status`、`/api/login` 和静态资源外，所有 `/api/*` 在认证启用时都要求已登录。
- 增加基础响应头：`X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy: no-referrer`。
- 记录 CRUD：
  - `GET /api/records?page=1&page_size=10`：按时间倒序，返回 `{items,total,page,page_size}`；`page_size` 只允许 10/20/30。
  - `POST /api/records`：新增，返回 201 和记录。
  - `GET /api/records/<id>`：编辑页读取。
  - `PUT /api/records/<id>`：完整更新。
  - `DELETE /api/records/<id>`：删除单条。
- 统计：`GET /api/stats?range=recent30`，调用 `calculator.py`，返回 `{days,warnings,first_date,last_date}`。
- 备份：`GET /api/export.csv`，按时间升序导出全部记录，带 UTF-8 BOM 和下载文件名。
- 导入：`POST /api/import`，请求 `{text,dry_run}`；先解析全部行。存在非法行时返回行号与原因且不写库；合法时按时间排序，事务内 `INSERT OR IGNORE`。`dry_run=true` 只返回将导入数、重复数和总记录数；正式提交返回实际导入/跳过数。
- 维护：
  - `POST /api/maintenance/delete-records`，请求 `{before,confirm:true}`；`before` 为 `null` 表示清空，否则只删除 `occurred_at < before`。缺少 `confirm:true` 返回 400。
  - `POST /api/maintenance/vacuum`，提交已有事务后执行 `VACUUM`，返回成功状态；只由设置页按钮调用。
  - `GET /api/health`：执行 `SELECT 1`，返回 `{status:"ok"}`，异常时返回 503 且不泄露内部错误。
- 输入校验集中在少量函数中：严格解析时间、拒绝不存在的日期和未来时间、金额最多两位小数且范围为 0–99,999,999.99；数据库唯一冲突转换为 409。

#### [db.py](file:///d:/Code/github/app-gas-fee/gas-fee-flask/db.py)

- 使用 Flask `g` 管理每请求一个连接，请求结束关闭；所有 SQL 使用 `?` 参数绑定。
- 连接设置：
  - `PRAGMA journal_mode=WAL`；
  - `PRAGMA busy_timeout=5000`；
  - `PRAGMA synchronous=NORMAL`；
  - `PRAGMA foreign_keys=ON`；
  - `row_factory=sqlite3.Row`。
- 使用 `PRAGMA user_version` 做轻量 schema 版本管理：
  - `0 → 1` 创建表；
  - 大于当前支持版本时启动失败，避免误写新库。
- 新表只保存必要数据：

```sql
CREATE TABLE records (
  id INTEGER PRIMARY KEY,
  occurred_at TEXT NOT NULL UNIQUE,
  balance_cents INTEGER NOT NULL
    CHECK (typeof(balance_cents) = 'integer' AND balance_cents >= 0),
  top_up_cents INTEGER NOT NULL DEFAULT 0
    CHECK (typeof(top_up_cents) = 'integer' AND top_up_cents >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
```

- `occurred_at` 统一为 `YYYY-MM-DDTHH:mm:ss`；唯一约束同时提供时间索引，不再重复创建同字段索引。
- 运行时数据库、`-wal` 和 `-shm` 文件均不进入 Git 或镜像。

#### [calculator.py](file:///d:/Code/github/app-gas-fee/gas-fee-flask/calculator.py)

实现无 Flask 依赖的纯计算函数：

1. 输入按 `occurred_at` 升序的记录，金额为整数分。
2. 对相邻记录计算：
   - `duration = curr.time - prev.time`；
   - `total_cents = prev.balance_cents - curr.balance_cents + curr.top_up_cents`。
3. `duration <= 0` 理论上被唯一约束阻止，仍作为防御性异常报告；`total_cents < 0` 时跳过该区间并生成包含起止时间的 warning。
4. 使用 `Fraction` 保存每个日切片的费用分：`total_cents * slice_seconds / duration_seconds`；按自然日累加费用和覆盖秒数。
5. 每日记录数按 `occurred_at[:10]` 统计；`record_count > 1` 标记多次记录。
6. 完整日条件：不是全局首条/末条记录日期，且当日有效覆盖至少 `86_040` 秒（23.9 小时）。
7. 每日费用在最终输出时用 `ROUND_HALF_UP` 转为两位小数；不对中间切片做浮点累计。
8. 根据 range 生成连续日期，包括无记录的零费用日期；返回每日：
   - `date`；
   - `cost`（两位小数字符串）；
   - `coverage_seconds`；
   - `record_count`；
   - `is_complete`；
   - `has_multiple_records`。

### 6.2 新增前端

#### [static/index.html](file:///d:/Code/github/app-gas-fee/gas-fee-flask/static/index.html)

- 提供应用外壳、登录视图挂载点、主内容区和底部操作栏。
- 只引用本地 `/static/styles.css` 与 `/static/app.js`，不使用 CDN、外部字体或图片。
- 设置 viewport，允许正常缩放，保留无障碍表单标签和按钮名称。

#### [static/app.js](file:///d:/Code/github/app-gas-fee/gas-fee-flask/static/app.js)

- 使用 hash 路由：`#/`、`#/add`、`#/edit/<id>`、`#/settings`，监听 `hashchange`，无需引入前端路由库。
- 统一 `api()` 封装：处理 JSON、401、409 和网络错误；401 时显示登录视图。
- 首页：
  - 并行获取当前页记录和图表统计；
  - 自动 max 为“实际最大日费用与 10 元的较大值”，删除参考版手动费用上限；
  - 柱宽按天数采用 40/30/20/15px，金额标签按天数显示 2 位或 1 位；
  - 渲染蓝/橙/紫柱、横向滚动容器和图例，数据更新后滚动到最右；
  - 显示负消耗异常警告，不阻断其他日期数据；
  - 历史卡片显示 `MM-DD HH:mm`、余额和非零充值，点击进入编辑；
  - 底部分页和固定“设置 / 添加记录”按钮。
- 添加/编辑：
  - 使用原生 `datetime-local`，步长 60 秒；
  - 余额必填、充值可选且默认 0；
  - 提供“使用当前时间”；
  - 保存中禁用提交，成功后返回首页；
  - 编辑页提供删除和二次确认。
- 设置：
  - 显示总记录数、范围选择、每页条数，偏好存 `localStorage`，变更后首页立即生效；
  - CSV 文件选择与文本域共用同一导入预览流程；
  - 导出使用带 Cookie 的同源下载；
  - 提供“清空全部”和“删除指定时间之前”两个独立危险操作及确认文案；
  - 提供“压缩数据库”按钮，说明仅建议大量删除后使用；
  - 认证启用时显示退出登录。
- 所有来自服务端或文件内容的动态文本在作为 HTML 插入前转义；不回显整行敏感/无关内容。

#### [static/styles.css](file:///d:/Code/github/app-gas-fee/gas-fee-flask/static/styles.css)

- 复用参考配色：页面 `#f5f8fc` 左右、主色 `#0080ff`、强调橙 `#ff9900`、多次紫 `#9333ea`、危险红 `#dc2626`，卡片白色、圆角和轻阴影。
- 移动优先；内容桌面端最大宽度约 860px 并居中，底部操作栏宽度与内容容器一致。
- 固定底栏预留安全区和页面底部 padding；表单、按钮、空状态、加载、错误、警告和确认弹窗样式完整。
- 图表高度固定在约 200px 内，柱体最小非零高度 4px；页面本身不产生横向滚动。

### 6.3 测试

#### [tests/test_calculator.py](file:///d:/Code/github/app-gas-fee/gas-fee-flask/tests/test_calculator.py)

使用标准库 `unittest`，至少覆盖：

- 24 小时区间跨两个自然日的 16/8 小时分摊；
- 跨月区间；
- `curr.top_up` 加回及第一条充值忽略；
- 同日多条紫色优先级和完整日判断；
- 负消耗跳过、warning 生成、其他区间继续计算；
- 零费用日期补齐、近 7/30 天边界和本月截止今天；
- 多位小数分摊后的四舍五入。

#### [tests/test_api.py](file:///d:/Code/github/app-gas-fee/gas-fee-flask/tests/test_api.py)

使用临时 SQLite 文件和 Flask test client，覆盖：

- CRUD、时间倒序、分页、重复时间 409；
- 非法日期（含 2 月 31 日）、未来时间、负金额、超过两位小数；
- 导入 dry-run、正式导入、重复跳过、非法行整批回滚；
- CSV 表头、BOM、导出后再导入的金额一致性；
- 清空/按时间清理的确认约束和 cutoff 边界；
- VACUUM 后仍可读写；
- `APP_PASSWORD` 未配置/已配置两种模式、未登录 401、错误/正确密码、退出；
- 健康检查无需认证；超过 2 MB 的请求返回 413。

### 6.4 依赖与部署

#### [requirements.txt](file:///d:/Code/github/app-gas-fee/gas-fee-flask/requirements.txt)

只增加运行依赖：Flask 3.x、Waitress 3.x。测试使用标准库，不引入 pytest、ORM 或迁移框架。实施时记录实际验证过的精确版本，保证构建可复现。

#### [Dockerfile](file:///d:/Code/github/app-gas-fee/gas-fee-flask/Dockerfile)

- 基于 `python:3.12-alpine`；
- 安装依赖后复制 `app.py`、`db.py`、`calculator.py` 和 `static/`；
- 创建 `/data`，使用非 root 用户运行；
- 设置 `DB_PATH=/data/gas.db`、`TZ=Asia/Shanghai`；
- 暴露 8000，健康检查请求 `/api/health`；
- 使用 Waitress 单进程启动，避免多个调度器，也适配 SQLite 单写者模型。

#### [docker-compose.yml](file:///d:/Code/github/app-gas-fee/gas-fee-flask/docker-compose.yml)

- 顶层 `name: gas-fee-flask`，使用独立 Compose project、网络和数据卷，不与根目录应用共同启停；
- 单服务，端口默认 `8081:8000`，并允许通过 `GAS_FEE_PORT` 覆盖，避免与另一套应用的 8080 冲突；
- `./data:/data` 持久化，宿主数据目录固定在 `gas-fee-flask/data/`；
- 传入 `TZ`、`DB_PATH`、可选 `APP_PASSWORD`、`SECRET_KEY`、`COOKIE_SECURE`；
- `restart: unless-stopped`；
- `json-file` 日志 `max-size=10m`、`max-file=3`；
- 健康检查间隔 30 秒、超时 5 秒、重试 3 次。
- Linux bind mount 若出现权限问题，需让 `gas-fee-flask/data/` 对容器 UID 可写；不通过把数据库改存镜像层规避。该注意事项在最终交付说明中给出。

#### [.dockerignore](file:///d:/Code/github/app-gas-fee/gas-fee-flask/.dockerignore)

以 `gas-fee-flask/` 为构建上下文，排除 `data/`、测试缓存、`__pycache__/`、虚拟环境、本地数据库和测试文件，避免运行数据进入镜像。

#### [.gitignore](file:///d:/Code/github/app-gas-fee/gas-fee-flask/.gitignore)

在子目录新建独立忽略文件：`data/`、`*.db`、`*.db-wal`、`*.db-shm`、`.venv/`、`__pycache__/`、`.env`。不修改根目录 `.gitignore`。

#### 不修改 README

不编辑根目录另一套应用正在使用的 README，也不主动新增 Markdown 文档。启动命令、环境变量、数据目录权限和备份注意事项在最终回复中简要说明；核心算法与维护行为由测试和代码保证。

## 7. 数据库体积与长期运行策略

1. **不自动删除历史账务**。按每周两条估算，十年约千条记录，SQLite 体积远小于日志和镜像，自动过期反而有账务风险。
2. 用时间唯一索引支撑排序、分页和 cutoff 删除；历史列表每页最多 30 条，统计接口只返回所选范围的日期点。
3. 导入请求限制 2 MB，避免一次性提交超大文本造成内存和事务峰值。
4. 手动清理必须明确 cutoff 和二次确认；删除只提交一次参数化事务，返回删除条数。
5. 删除后空闲页通常会被 SQLite 复用，因此不自动 VACUUM。只有用户点击“压缩数据库”时才执行；执行前确保没有未提交事务，并提示可能短暂锁库和需要额外磁盘空间。
6. 不采用启动时全表去重、按分钟合并或每次删除后 VACUUM；防重复依靠唯一约束和提交按钮禁用。
7. 不保存票据照片，不引入对象存储；应用日志输出到 stdout，由 Docker 轮转限制总量。

## 8. 风险与缓解

| 风险 | 缓解 |
|---|---|
| 误清空或误删历史 | 二次确认、API 强制 `confirm:true`、cutoff 严格小于、界面提醒先导出；测试覆盖未确认请求。 |
| 时间/时区造成错日 | 统一 UTC+8 本地挂钟时间，严格解析，不使用 JS `Date` 解析日期键；跨日和跨月测试。 |
| 金额浮点误差 | 入库为整数分，分摊使用 `Fraction`，仅在每日输出时四舍五入到分。 |
| 负数区间被误当成零消耗 | 明确跳过并在首页列出异常起止时间，提示检查充值或余额记录。 |
| VACUUM 锁库或额外占盘 | 不自动执行，只在显式操作时运行；设置 busy timeout，并在设置页说明使用时机。 |
| 可选密码因配置弱密钥而不安全 | 启用密码时强制至少 32 字符 `SECRET_KEY`，Cookie HttpOnly/SameSite，生产建议 HTTPS。 |
| 容器重建丢数据 | `/data` 单卷持久化，Compose 重启后验证；数据库文件不打入镜像。 |
| 导入部分成功造成半批数据 | 全部行先校验，合法批量写入处于同一事务；重复时间只跳过、不覆盖。 |

## 9. 验证步骤

实施后必须取得以下新鲜证据，不能只凭代码判断完成。以下本地命令均以 `gas-fee-flask/` 为工作目录，不进入根目录另一套实现：

1. **后端单元/集成测试**

   ```powershell
   python -m unittest discover -s tests -v
   ```

   要求全部通过；测试临时数据库，不触碰 `data/gas.db`。

2. **本地接口冒烟**
   - 使用独立端口 `18081` 启动 Waitress：`.venv\Scripts\waitress-serve.exe --call --host=127.0.0.1 --port=18081 app:create_app`（若使用系统 Python，则调用对应环境的 `waitress-serve`）；
   - 请求 `http://127.0.0.1:18081/api/health`；
   - 新增两条已知记录并检查跨日统计；
   - 编辑、删除、导出各执行一次；
   - 用导出的 CSV 导入临时数据库并核对记录数与金额。

3. **浏览器验收**
   - 在 390 × 844 视口检查首页、表单、设置和弹窗，无页面级横向溢出；
   - 验证新增、编辑、删除、分页、范围切换、导入预览、异常警告；
   - 验证图表自动定位最新日期，桌面宽屏居中；
   - 若浏览器工具可用则实际操作并截图，否则明确说明未执行浏览器自动化。

4. **认证验证**
   - 空 `APP_PASSWORD` 时确认免登录；
   - 配置测试密码和 `SECRET_KEY` 后确认数据 API 未登录返回 401，登录、退出和错误密码行为符合 AC-6。

5. **Docker 验证（本机 Docker 可用时）**

   ```powershell
   docker compose config
   docker build -t gas-fee-flask:test .
   ```

   在 `gas-fee-flask/` 内用本项目 Compose 启动测试容器，默认访问 `http://localhost:8081`；若端口占用，仅通过 `GAS_FEE_PORT` 改端口。请求健康检查，新增记录并重启容器，确认记录仍存在；检查 `docker inspect` 的日志配置为 10 MB/3 文件。验证结束只停止本项目的 Compose 服务，不执行会影响根目录项目的 Docker 操作。若 Docker 不可用，最终明确标注该项未验证，不宣称容器验证通过。

## 10. 实施顺序

1. 检查 `gas-fee-flask/` 是否已存在；若存在非本任务文件则停止并询问。只创建该子目录及其中文件，不读取、不修改根目录并行实现，不执行 `git add`、commit、push 或任何 Git 维护命令。
2. 在子目录新建 `db.py` 与 `calculator.py`，先写计算和数据库边界测试。
3. 在子目录新建 `app.py`，接通 CRUD、统计、导入导出、清理、认证和健康检查。
4. 在子目录新建 `static/` 三个文件，完成移动端页面与交互。
5. 添加子目录依赖、Docker 文件和独立 `.gitignore`；不修改根 README、根 `.gitignore` 或其他根目录配置。
6. 运行完整测试、接口和浏览器验证；修复发现的问题后重跑相关测试。
7. 汇总子目录改动、访问端口、验证结果和任何未执行的部署验证；不自动提交、不推送。

## 11. 评审记录与保留意见

- v1 曾计划只保存到分钟并仅接受简单 CSV；架构评审指出这会损失带秒历史数据，且可选认证缺少会话密钥约束。v2 已改为保留秒、兼容 ISO 导入，并强制安全 `SECRET_KEY`。
- 评审还明确：本月不展示未来零值；VACUUM 必须在事务外显式执行；非法导入整批回滚。
- Critic 结论：**APPROVED**。保留意见：首版统计会读取全部记录后在内存中分摊。对每周数次、十年千条级数据这是最简单且正确的选择；若未来单库达到数十万行或导入超大历史文件，应再改为按范围查询边界记录和预聚合，而不是现在提前增加复杂度。
- 另一保留意见：应用未内置登录限流。该缺口由“可选强密码 + 推荐反向代理 TLS/限流”约束，不纳入首版多用户安全体系。

## 12. 明确不做

- 自动过期删除、定时归档、启动去重和自动 VACUUM；
- 多用户、注册、权限角色和多车辆；
- 油价、升数、里程和油耗算法；
- 票据照片、消息推送、PWA、微信小程序；
- 复杂报表、年度对比、预算和多币种；
- 修改、评审或合并根目录另一套 AI 实现；
- 未经用户要求的 Git commit、push 或外部部署。
