# Docker 部署常见问题解答

## 1. `version: '3.8'` 可以删除吗？

**答案：可以删除**

现代 Docker Compose（v2.x+）不再需要 `version` 字段。该字段在旧版本中用于指定配置文件格式版本，但现在已成为可选项。

**已修改**：已从 `docker-compose.yml` 中删除该字段。

## 2. `TARO_APP` 前缀的作用

### 命名约定

- **前端**：`TARO_APP_SUPABASE_ANON_KEY`
- **后端**：`SUPABASE_ANON_KEY`

### 为什么不同？

#### 前端命名（TARO_APP_）

`TARO_APP` 是 Taro 框架的环境变量命名约定：

```javascript
// Taro 框架会自动识别以 TARO_APP_ 开头的环境变量
// 前端代码中访问方式：
const supabaseUrl = process.env.TARO_APP_SUPABASE_URL
const supabaseKey = process.env.TARO_APP_SUPABASE_ANON_KEY
```

**特点**：
- Taro 框架自动注入这些变量到前端代码
- 在构建时会被打包到静态文件中
- 遵循 Taro 官方最佳实践

#### 后端命名（SUPABASE_）

`SUPABASE` 是 Supabase 官方镜像的环境变量命名约定：

```yaml
# Supabase 官方镜像要求的环境变量名
SUPABASE_ANON_KEY: 匿名访问密钥
SUPABASE_SERVICE_ROLE_KEY: 服务角色密钥
```

**特点**：
- Supabase 官方镜像要求的标准命名
- 用于配置 Supabase 服务本身

### 会有问题吗？

**不会有问题**，因为：

1. **值相同**：两个环境变量的值是相同的密钥
2. **作用域不同**：
   - 前端变量：在构建时注入到前端代码
   - 后端变量：在运行时配置 Supabase 服务
3. **互不干扰**：它们在不同的容器中使用

### 配置示例

```yaml
services:
  gas-fee-app:
    environment:
      # 前端使用 TARO_APP_ 前缀（Taro 约定）
      - TARO_APP_SUPABASE_ANON_KEY=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...

  supabase:
    environment:
      # 后端使用 SUPABASE_ 前缀（Supabase 约定）
      - SUPABASE_ANON_KEY=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...
```

## 3. Supabase 需要这么多端口吗？

### 端口说明

| 端口 | 服务 | 用途 | 是否必需 |
|------|------|------|----------|
| 54321 | Kong API Gateway | 前端访问 Supabase API | ✅ 必需 |
| 54322 | PostgreSQL | 数据库连接 | ⚠️ 可选 |
| 54323 | Supabase Studio | 管理界面 | ✅ 建议保留 |
| 54324 | Realtime | 实时订阅功能 | ⚠️ 可选 |
| 54325 | Storage API | 文件存储 API | ⚠️ 可选 |

### 简化建议

**最小配置**（仅基本功能）：
```yaml
ports:
  - "54321:54321"  # Kong API Gateway（前端访问）
```

**推荐配置**（包含管理界面）：
```yaml
ports:
  - "54321:54321"  # Kong API Gateway（前端访问）
  - "54323:54323"  # Supabase Studio（管理界面）
```

**已修改**：已简化为只暴露 54321 和 54323 端口。

## 4. 前端构建流程

### 构建流程

```
源代码 → npm 构建 → 静态文件 → Nginx 托管
```

### 详细步骤

#### 1. Dockerfile 构建阶段

```dockerfile
# 第一阶段：构建H5版本
FROM node:18-alpine AS builder
WORKDIR /app
COPY package.json pnpm-lock.yaml ./
RUN npm install -g pnpm
RUN pnpm install
COPY . .
RUN npx taro build --type h5  # 构建静态文件
```

**说明**：
- 使用 Node.js 容器
- 安装依赖（pnpm）
- 执行 `taro build --type h5` 构建 H5 版本
- 生成静态文件到 `/app/dist` 目录

#### 2. Dockerfile 部署阶段

```dockerfile
# 第二阶段：部署静态文件
FROM nginx:alpine
COPY --from=builder /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
```

**说明**：
- 使用 Nginx 容器
- 复制构建产物到 Nginx 静态文件目录
- 配置 Nginx 服务器
- 暴露 80 端口提供服务

### 为什么使用 Nginx？

1. **高性能**：Nginx 专为静态文件服务优化
2. **轻量级**：Alpine 镜像仅 5MB
3. **成熟稳定**：生产环境广泛使用
4. **配置灵活**：支持路由重写、缓存等

### 构建产物

```
/app/dist/
├── index.html          # 入口文件
├── static/
│   ├── css/           # 样式文件
│   ├── js/            # JavaScript 文件
│   └── images/        # 图片资源
└── ...
```

## 5. 重要修改说明

### 修改 1：删除 version 字段

```yaml
# 修改前
version: '3.8'
services:
  ...

# 修改后
services:
  ...
```

### 修改 2：简化端口配置

```yaml
# 修改前
ports:
  - "54321:54321"
  - "54322:54322"
  - "54323:54323"
  - "54324:54324"
  - "54325:54325"

# 修改后
ports:
  - "54321:54321"  # Kong API Gateway（前端访问）
  - "54323:54323"  # Supabase Studio（管理界面）
```

### 修改 3：修正构建命令

```dockerfile
# 修改前
RUN npm run build:h5

# 修改后
RUN npx taro build --type h5
```

**原因**：`package.json` 中的构建脚本被禁用，需要直接使用 Taro CLI。

## 6. 部署验证

### 验证步骤

1. **构建镜像**：
   ```bash
   docker-compose build
   ```

2. **启动服务**：
   ```bash
   docker-compose up -d
   ```

3. **验证前端**：
   - 访问：http://localhost:8080
   - 应该看到燃气费用统计应用

4. **验证后端**：
   - 访问：http://localhost:54323
   - 应该看到 Supabase Studio 管理界面

### 故障排除

#### 前端无法访问后端

**症状**：前端页面加载，但数据无法显示

**检查**：
1. 确认 Supabase 容器正常运行
2. 检查环境变量配置是否正确
3. 查看浏览器控制台错误信息

#### 构建失败

**症状**：Docker 构建过程中出错

**检查**：
1. 确认 `pnpm-lock.yaml` 文件存在
2. 检查网络连接（需要下载依赖）
3. 查看 Docker 构建日志

## 7. 总结

### 关键要点

1. ✅ `version` 字段可以删除
2. ✅ `TARO_APP` 前缀是 Taro 框架约定，不会造成问题
3. ✅ Supabase 端口可以简化
4. ✅ 前端是 npm 构建后由 Nginx 托管

### 最佳实践

- 使用多阶段构建减小镜像大小
- 简化不必要的端口暴露
- 遵循框架和服务的命名约定
- 使用环境变量管理配置