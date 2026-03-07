# Docker部署说明

## 1. 项目概述

本项目是一个燃气余额记录用量分析应用，基于Taro + React + TypeScript开发，支持H5和微信小程序平台。本说明文档主要介绍如何使用Docker部署H5版本的应用。

## 2. 部署准备

### 2.1 环境要求

- Docker
- Docker Compose
- Git

### 2.2 项目结构

```
├── Dockerfile          # Docker构建文件
├── docker-compose.yml  # Docker Compose配置文件
├── nginx.conf          # Nginx配置文件
├── .env.docker         # Docker环境变量配置
├── deploy.sh           # 部署脚本
└── ...
```

## 3. 部署步骤

### 3.1 克隆项目

```bash
git clone https://github.com/your-username/app-gas-fee.git
cd app-gas-fee
```

### 3.2 构建和运行

#### 方法一：使用部署脚本

```bash
# 赋予脚本执行权限
chmod +x deploy.sh

# 运行部署脚本
./deploy.sh
```

#### 方法二：手动执行命令

```bash
# 构建镜像
docker compose build

# 启动容器
docker compose up -d

# 查看容器状态
docker compose ps
```

### 3.3 访问应用

部署完成后，通过以下地址访问应用：

```
http://localhost:8080
```

## 4. 配置说明

### 4.1 环境变量

环境变量配置在 `.env.docker` 文件中，主要包括：

- `TARO_APP_SUPABASE_URL`：Supabase 服务地址
- `TARO_APP_SUPABASE_ANON_KEY`：Supabase 匿名访问密钥
- `TARO_APP_APP_ID`：应用ID

### 4.2 端口配置

默认情况下，应用通过 `8080` 端口访问。如果需要修改端口，可以在 `docker-compose.yml` 文件中修改：

```yaml
ports:
  - "8080:80"  # 左边是宿主机端口，右边是容器端口
```

## 5. 常用命令

### 5.1 启动服务

```bash
docker compose up -d
```

### 5.2 停止服务

```bash
docker compose down
```

### 5.3 查看日志

```bash
docker compose logs -f
```

### 5.4 重启服务

```bash
docker compose restart
```

### 5.5 构建镜像

```bash
docker compose build
```

## 6. 注意事项

1. **网络连接**：应用需要连接到 Supabase 服务，请确保网络连接正常。

2. **环境变量**：请确保 `.env.docker` 文件中的环境变量配置正确，特别是 Supabase 相关的配置。

3. **端口冲突**：如果 `8080` 端口已被占用，请修改 `docker-compose.yml` 文件中的端口映射。

4. **构建时间**：首次构建可能需要较长时间，因为需要安装依赖和构建项目。

5. **微信小程序**：本部署方案仅适用于 H5 版本，微信小程序版本需要通过微信开发者工具进行部署。

## 7. 故障排除

### 7.1 容器启动失败

检查容器日志：

```bash
docker compose logs gas-fee-app
```

### 7.2 应用访问失败

1. 检查容器是否正常运行：
   ```bash
   docker compose ps
   ```

2. 检查端口是否正确映射：
   ```bash
   netstat -tuln | grep 8080
   ```

3. 检查网络连接：
   ```bash
   docker network inspect gas-fee-network
   ```

### 7.3 数据库连接失败

检查 Supabase 服务地址和密钥是否正确配置在 `.env.docker` 文件中。

## 8. 总结

通过 Docker 部署，您可以快速搭建和运行燃气费用统计应用的 H5 版本，无需配置复杂的前端开发环境。部署过程简单，维护方便，适合在各种环境中使用。