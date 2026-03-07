#!/bin/bash

# 部署脚本

echo "=== 燃气费用统计应用部署脚本 ==="

echo "1. 构建Docker镜像..."
docker-compose build

echo "2. 启动容器..."
docker-compose up -d

echo "3. 查看容器状态..."
docker-compose ps

echo "4. 部署完成！"
echo "应用访问地址: http://localhost:8080"
echo ""
echo "停止服务命令: docker-compose down"
echo "查看日志命令: docker-compose logs -f"
