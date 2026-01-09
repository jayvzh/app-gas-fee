# 完整日判断逻辑说明

## 问题描述
之前的实现中，所有日期都显示为橙色（非完整日），这是因为完整日的判断逻辑不正确。

## 原有逻辑（错误）
```typescript
isComplete: info.hours >= 24
```
这个逻辑只是简单判断该日期的消耗小时数是否 ≥24 小时，但这不能准确反映该日期是否为"完整日"。

## 正确的完整日定义

### 1. 完整日
满足以下所有条件的日期才是完整日：
- **不是第一条记录的日期**（首日）
- **不是最后一条记录的日期**（尾日）
- **该日期的消耗时间覆盖接近24小时**（≥23.9小时，允许一点误差）

### 2. 非完整日
以下情况为非完整日：
- **首日**：第一条记录的日期（因为不知道 00:00 之前的情况）
- **尾日**：最后一条记录的日期（因为不知道 24:00 之后的情况）
- **中间日但不足24小时**：某天没有覆盖完整 24 小时

### 3. 多次记录日
如果某天有多条原始记录（不仅仅是跨天区间切割出来的），用紫色标识，并显示记录次数。

## 新的实现逻辑

```typescript
// 统计每天的原始记录数量
const recordCountMap = new Map<string, number>()
for (const record of records) {
  const date = formatDate(new Date(record.datetime))
  recordCountMap.set(date, (recordCountMap.get(date) || 0) + 1)
}

// 获取第一条和最后一条记录的日期
const firstRecordDate = formatDate(new Date(records[0].datetime))
const lastRecordDate = formatDate(new Date(records[records.length - 1].datetime))

// 判断是否为完整日
const isFirstDay = date === firstRecordDate
const isLastDay = date === lastRecordDate
const isComplete = !isFirstDay && !isLastDay && info.hours >= 23.9

// 判断是否有多次记录
const recordCount = recordCountMap.get(date) || 0
const hasMultipleRecords = recordCount > 1
```

## 颜色逻辑

```typescript
// 1. 有多次记录：紫色 (#9333ea) - 优先级最高
// 2. 完整日：蓝色 (#0080ff)
// 3. 非完整日：橙色 (#ff9900)
let barColor = '#ff9900' // 默认橙色（非完整日）
if (dc.hasMultipleRecords) {
  barColor = '#9333ea' // 紫色（多次记录）
} else if (dc.isComplete) {
  barColor = '#0080ff' // 蓝色（完整日）
}
```

## 示例说明

假设有以下记录：
1. 2026-01-01 08:00 - 余额 150 元
2. 2026-01-02 10:00 - 余额 145 元
3. 2026-01-02 20:00 - 余额 140 元
4. 2026-01-03 09:00 - 余额 135 元
5. 2026-01-04 08:00 - 余额 130 元
6. 2026-01-05 08:00 - 余额 125 元

结果：
- **01-01**：橙色（首日，非完整日）
- **01-02**：紫色（有2条记录，多次记录日）
- **01-03**：蓝色（中间日，覆盖完整24小时，完整日）
- **01-04**：蓝色（中间日，覆盖完整24小时，完整日）
- **01-05**：橙色（尾日，非完整日）

## 数据类型更新

```typescript
export interface DailyCost {
  date: string // YYYY-MM-DD 格式
  cost: number // 当日总费用（元）
  hours: number // 当日消耗小时数
  isComplete: boolean // 是否为完整日（覆盖完整24小时）
  hasMultipleRecords: boolean // 是否有多次记录（一天内有多条原始记录）
  recordCount: number // 该日期的原始记录数量
}
```

## 用户界面

图例显示：
- 🟦 完整日：中间日期，覆盖完整24小时
- 🟧 非完整日：首尾日期或不足24小时
- 🟪 多次：一天有多次记录（显示 ×N）

提示文字：
"左右滑动查看更多数据 · 首尾日为非完整日"
