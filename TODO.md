# 任务：燃气费用统计应用

## 计划
- [x] 步骤 1：读取关键配置文件（已完成）
  - [x] 读取 package.json
  - [x] 读取 src/app.scss
  - [x] 读取 tailwind.config.js
- [x] 步骤 2：初始化 Supabase 并创建数据库表（已完成）
  - [x] 初始化 Supabase 项目
  - [x] 创建 gas_records 表
  - [x] 添加初始测试数据
- [x] 步骤 3：创建数据类型和 API 封装（已完成）
  - [x] 创建 src/db/types.ts
  - [x] 创建 src/db/api.ts
- [x] 步骤 4：实现核心计算引擎（已完成）
  - [x] 创建 src/utils/gasCalculator.ts
- [x] 步骤 5：配置颜色系统和路由（已完成）
  - [x] 更新 src/app.scss
  - [x] 更新 tailwind.config.js
  - [x] 更新 src/app.config.ts
- [x] 步骤 6：创建主页（图表+记录列表）（已完成）
  - [x] 创建 src/pages/index/index.tsx
  - [x] 创建 src/pages/index/index.config.ts
- [x] 步骤 7：创建添加记录页（已完成）
  - [x] 创建 src/pages/add-record/index.tsx
  - [x] 创建 src/pages/add-record/index.config.ts
- [x] 步骤 8：创建编辑记录页（已完成）
  - [x] 创建 src/pages/edit-record/index.tsx
  - [x] 创建 src/pages/edit-record/index.config.ts
- [x] 步骤 9：安装图表依赖并运行 lint 检查（已完成）

## 注意事项
- 核心算法：消耗区间计算和按自然日切割
- 数据库：单表 gas_records（id, datetime, balance, top_up）
- 不需要登录功能
- 图表使用 echarts-for-weixin
- 所有功能已实现并通过 lint 检查
