// 燃气记录数据类型定义

/**
 * 燃气记录表结构
 */
export interface GasRecord {
  id: string
  datetime: string // ISO 8601 格式的时间字符串
  balance: number // 当前燃气余额（元）
  top_up: number // 本次充值金额（元）
  created_at: string
}

/**
 * 添加燃气记录的输入参数
 */
export interface AddGasRecordInput {
  datetime: string // ISO 8601 格式
  balance: number
  top_up: number
}

/**
 * 更新燃气记录的输入参数
 */
export interface UpdateGasRecordInput {
  datetime?: string
  balance?: number
  top_up?: number
}

/**
 * 每日费用计算结果
 */
export interface DailyCost {
  date: string // YYYY-MM-DD 格式
  cost: number // 当日总费用（元）
  hours: number // 当日消耗小时数
  isComplete: boolean // 是否为完整日（覆盖完整24小时）
  hasMultipleRecords: boolean // 是否有多次记录（一天内有多条原始记录）
  recordCount: number // 该日期的原始记录数量
}
