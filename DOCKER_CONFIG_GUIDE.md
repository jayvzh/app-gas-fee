# Docker 配置说明

## 配置项说明

### 前端配置（gas-fee-app）

| 配置项 | 说明 | 是否必需 |
|--------|------|----------|
| `TARO_APP_SUPABASE_URL` | Supabase 服务地址，前端通过此地址访问后端 API | ✅ 必需 |
| `TARO_APP_SUPABASE_ANON_KEY` | 匿名访问密钥，用于前端访问 Supabase API 的认证 | ✅ 必需 |
| `TARO_APP_APP_ID` | 应用标识，用于区分不同应用实例 | ⚠️ 可选但建议保留 |

### 后端配置（supabase）

| 配置项 | 说明 | 是否必需 |
|--------|------|----------|
| `POSTGRES_PASSWORD` | PostgreSQL 数据库密码 | ✅ 必需 |
| `SUPABASE_DB_PASSWORD` | Supabase 数据库密码 | ✅ 必需 |
| `SUPABASE_ANON_KEY` | 匿名访问密钥，需与前端配置一致 | ✅ 必需 |
| `SUPABASE_SERVICE_ROLE_KEY` | 服务角色密钥，用于管理操作 | ✅ 必需 |

## 配置项能否简化？

### 不能简化的原因

1. **安全认证**：Supabase 使用 JWT 令牌进行身份验证，密钥是必需的
2. **前后端通信**：前端需要知道后端服务地址和认证密钥
3. **数据安全**：数据库密码保护数据不被未授权访问
4. **权限控制**：不同密钥对应不同权限级别

### 配置项关系

```
前端应用 ──使用──> TARO_APP_SUPABASE_ANON_KEY
                              │
                              │ 必须一致
                              │
Supabase 服务 ──提供──> SUPABASE_ANON_KEY
```

## 如何生成真实密钥

### 方法一：使用 Supabase CLI

```bash
# 安装 Supabase CLI
npm install -g supabase

# 登录 Supabase
supabase login

# 生成密钥
supabase gen keys
```

### 方法二：使用在线工具

1. 访问 https://supabase.com/dashboard
2. 创建新项目或选择现有项目
3. 在项目设置中找到 API 密钥
4. 复制 `anon` 和 `service_role` 密钥

### 方法三：手动生成 JWT

```bash
# 使用 Node.js 生成
node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"
```

## 示例配置

### 当前配置（示例）

```yaml
environment:
  # 前端配置
  - TARO_APP_SUPABASE_URL=http://supabase:54321
  - TARO_APP_SUPABASE_ANON_KEY=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJvbGUiOiJhbm9uIiwiaWF0IjoxNjQxNzY5MjAwLCJleHAiOjE5NTczNDUyMDB9.YourAnonKeySignatureHere
  - TARO_APP_APP_ID=app-8reyht484cg1

  # 后端配置
  - POSTGRES_PASSWORD=YourSecurePostgresPassword123
  - SUPABASE_DB_PASSWORD=YourSecureSupabasePassword123
  - SUPABASE_ANON_KEY=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJvbGUiOiJhbm9uIiwiaWF0IjoxNjQxNzY5MjAwLCJleHAiOjE5NTczNDUyMDB9.YourAnonKeySignatureHere
  - SUPABASE_SERVICE_ROLE_KEY=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJvbGUiOiJzZXJ2aWNlX3JvbGUiLCJpYXQiOjE2NDE3NjkyMDAsImV4cCI6MTk1NzM0NTIwMH0.YourServiceRoleKeySignatureHere
```

### 生产环境配置建议

```yaml
environment:
  # 使用强密码
  - POSTGRES_PASSWORD=<64位随机字符串>
  - SUPABASE_DB_PASSWORD=<64位随机字符串>
  
  # 使用真实 JWT 密钥
  - SUPABASE_ANON_KEY=<从 Supabase 获取的真实密钥>
  - SUPABASE_SERVICE_ROLE_KEY=<从 Supabase 获取的真实密钥>
```

## 安全建议

1. **不要提交真实密钥到版本控制系统**
2. **使用环境变量文件**：创建 `.env.local` 存储真实密钥
3. **定期更换密钥**：建议每 90 天更换一次
4. **使用密钥管理服务**：生产环境建议使用 Vault 或 AWS Secrets Manager

## 部署步骤

1. 复制示例配置文件
2. 替换示例密钥为真实密钥
3. 启动服务：`docker-compose up -d`
4. 验证配置：访问 http://localhost:8080

## 故障排除

### 密钥不匹配

**症状**：前端无法连接后端，返回 401 错误

**解决**：确保前端和后端的 `SUPABASE_ANON_KEY` 完全一致

### 数据库连接失败

**症状**：Supabase 启动失败

**解决**：检查 `POSTGRES_PASSWORD` 和 `SUPABASE_DB_PASSWORD` 是否正确配置

## 总结

- 所有配置项都是必需的，不能简化
- 密钥需要前后端保持一致
- 示例配置仅供测试，生产环境需使用真实密钥
- 建议使用密钥管理服务保护敏感信息