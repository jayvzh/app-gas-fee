/*
# 创建燃气记录表

## 1. 新建表
- `gas_records`
  - `id` (uuid, 主键, 自动生成)
  - `datetime` (timestamptz, 记录时间, 精确到分钟, 不可为空)
  - `balance` (numeric(10,2), 当前燃气余额（元）, 不可为空, 必须 >= 0)
  - `top_up` (numeric(10,2), 本次充值金额（元）, 默认 0, 必须 >= 0)
  - `created_at` (timestamptz, 创建时间, 默认当前时间)

## 2. 索引
- 在 datetime 字段上创建索引以优化查询性能

## 3. 约束
- datetime 必须唯一（不允许同一时间点有多条记录）
- balance 和 top_up 必须为非负数

## 4. 安全策略
- 此表为公开数据，不启用 RLS
- 所有用户可以进行增删改查操作（工具型应用，单用户使用）

## 5. 初始测试数据
- 插入一些测试数据用于演示和测试
*/

-- 创建燃气记录表
CREATE TABLE IF NOT EXISTS gas_records (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    datetime timestamptz NOT NULL UNIQUE,
    balance numeric(10,2) NOT NULL CHECK (balance >= 0),
    top_up numeric(10,2) NOT NULL DEFAULT 0 CHECK (top_up >= 0),
    created_at timestamptz DEFAULT now()
);

-- 创建索引以优化按时间查询
CREATE INDEX IF NOT EXISTS idx_gas_records_datetime ON gas_records(datetime DESC);

-- 插入初始测试数据（模拟一周的燃气使用情况）
INSERT INTO gas_records (datetime, balance, top_up) VALUES
    ('2026-01-01 08:00:00+08', 150.00, 200.00),  -- 1月1日充值200元，余额150元
    ('2026-01-01 20:00:00+08', 145.50, 0),       -- 1月1日晚上，消耗了4.5元
    ('2026-01-02 09:00:00+08', 140.20, 0),       -- 1月2日早上
    ('2026-01-02 21:00:00+08', 135.80, 0),       -- 1月2日晚上
    ('2026-01-03 08:30:00+08', 130.50, 0),       -- 1月3日早上
    ('2026-01-03 19:00:00+08', 125.30, 0),       -- 1月3日晚上
    ('2026-01-04 10:00:00+08', 120.00, 0),       -- 1月4日
    ('2026-01-05 08:00:00+08', 114.50, 0),       -- 1月5日
    ('2026-01-05 22:00:00+08', 109.20, 0),       -- 1月5日晚上
    ('2026-01-06 09:00:00+08', 103.80, 0),       -- 1月6日
    ('2026-01-06 20:00:00+08', 98.50, 0),        -- 1月6日晚上
    ('2026-01-07 08:00:00+08', 93.20, 0);        -- 1月7日（今天）
