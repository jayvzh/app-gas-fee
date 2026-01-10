// 燃气费用计算引擎

import type {DailyCost, GasRecord} from '@/db/types'

/**
 * 消耗区间
 */
interface ConsumptionInterval {
  startTime: Date
  endTime: Date
  totalCost: number // 区间总消耗费用
  hourlyRate: number // 每小时费用
  hours: number // 时间跨度（小时）
}

/**
 * 计算每日燃气费用
 * @param records 燃气记录列表（必须按时间升序排列）
 * @returns 每日费用数组
 */
export function calculateDailyCosts(records: GasRecord[]): DailyCost[] {
  // 如果记录少于2条，无法计算
  if (records.length < 2) {
    return []
  }

  // 统计每天的原始记录数量
  const recordCountMap = new Map<string, number>()
  for (const record of records) {
    const date = formatDate(new Date(record.datetime))
    recordCountMap.set(date, (recordCountMap.get(date) || 0) + 1)
  }

  // 构建消耗区间
  const intervals = buildConsumptionIntervals(records)

  // 按自然日切割消耗区间，并记录每天的时间覆盖范围
  const dailyInfo = splitIntervalsByDay(intervals)

  // 获取第一条和最后一条记录的日期
  const firstRecordDate = formatDate(new Date(records[0].datetime))
  const lastRecordDate = formatDate(new Date(records[records.length - 1].datetime))

  // 转换为数组并排序
  const dailyCosts: DailyCost[] = []
  for (const [date, info] of dailyInfo.entries()) {
    // 判断是否为完整日
    // 完整日的条件：
    // 1. 不是第一条记录的日期（首日）
    // 2. 不是最后一条记录的日期（尾日）
    // 3. 该日期的时间覆盖范围从 00:00 到 24:00（或接近24小时）
    const isFirstDay = date === firstRecordDate
    const isLastDay = date === lastRecordDate
    const isComplete = !isFirstDay && !isLastDay && info.hours >= 23.9 // 允许一点误差

    // 判断是否有多次记录
    const recordCount = recordCountMap.get(date) || 0
    const hasMultipleRecords = recordCount > 1

    dailyCosts.push({
      date,
      cost: Math.round(info.cost * 100) / 100, // 保留2位小数
      hours: Math.round(info.hours * 100) / 100,
      isComplete,
      hasMultipleRecords,
      recordCount
    })
  }

  // 按日期排序
  dailyCosts.sort((a, b) => a.date.localeCompare(b.date))

  return dailyCosts
}

/**
 * 构建消耗区间
 */
function buildConsumptionIntervals(records: GasRecord[]): ConsumptionInterval[] {
  const intervals: ConsumptionInterval[] = []

  for (let i = 0; i < records.length - 1; i++) {
    const currentRecord = records[i]
    const nextRecord = records[i + 1]

    const startTime = new Date(currentRecord.datetime)
    const endTime = new Date(nextRecord.datetime)

    // 计算时间跨度（小时）
    const hours = (endTime.getTime() - startTime.getTime()) / (1000 * 60 * 60)

    // 跳过无效区间
    if (hours <= 0) {
      console.warn('跳过无效区间：时间跨度 <= 0', currentRecord, nextRecord)
      continue
    }

    // 计算区间总消耗费用
    // 公式：总消耗 = 前一条记录的余额 - 后一条记录的余额 + 后一条记录的充值金额
    const totalCost = currentRecord.balance - nextRecord.balance + nextRecord.top_up

    // 跳过异常区间（消耗为负）
    if (totalCost < 0) {
      console.warn('跳过异常区间：消耗为负', currentRecord, nextRecord, totalCost)
      continue
    }

    // 计算每小时费用
    const hourlyRate = totalCost / hours

    intervals.push({
      startTime,
      endTime,
      totalCost,
      hourlyRate,
      hours
    })
  }

  return intervals
}

/**
 * 按自然日切割消耗区间
 */
function splitIntervalsByDay(intervals: ConsumptionInterval[]): Map<string, {cost: number; hours: number}> {
  const dailyCostMap = new Map<string, {cost: number; hours: number}>()

  for (const interval of intervals) {
    // 获取区间的起始日期和结束日期
    const startDate = new Date(interval.startTime)
    const endDate = new Date(interval.endTime)

    // 如果区间在同一天内
    if (isSameDay(startDate, endDate)) {
      const dateKey = formatDate(startDate)
      const existing = dailyCostMap.get(dateKey) || {cost: 0, hours: 0}
      dailyCostMap.set(dateKey, {
        cost: existing.cost + interval.totalCost,
        hours: existing.hours + interval.hours
      })
      continue
    }

    // 如果区间跨越多天，需要切割
    let currentTime = new Date(interval.startTime)
    const endTime = new Date(interval.endTime)

    while (currentTime < endTime) {
      // 计算当天的结束时间（当天的 23:59:59.999）
      const dayEnd = new Date(currentTime)
      dayEnd.setHours(23, 59, 59, 999)

      // 确定当前切片的结束时间
      const sliceEnd = dayEnd < endTime ? dayEnd : endTime

      // 计算当前切片的小时数
      const sliceHours = (sliceEnd.getTime() - currentTime.getTime()) / (1000 * 60 * 60)

      // 计算当前切片的费用
      const sliceCost = sliceHours * interval.hourlyRate

      // 累加到对应日期
      const dateKey = formatDate(currentTime)
      const existing = dailyCostMap.get(dateKey) || {cost: 0, hours: 0}
      dailyCostMap.set(dateKey, {
        cost: existing.cost + sliceCost,
        hours: existing.hours + sliceHours
      })

      // 移动到下一天的开始
      currentTime = new Date(dayEnd)
      currentTime.setMilliseconds(currentTime.getMilliseconds() + 1)
      currentTime.setHours(0, 0, 0, 0)
    }
  }

  return dailyCostMap
}

/**
 * 判断两个日期是否为同一天
 */
function isSameDay(date1: Date, date2: Date): boolean {
  return (
    date1.getFullYear() === date2.getFullYear() &&
    date1.getMonth() === date2.getMonth() &&
    date1.getDate() === date2.getDate()
  )
}

/**
 * 格式化日期为 YYYY-MM-DD
 */
function formatDate(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/**
 * 填充日期范围内的所有日期（包括没有数据的日期）
 */
export function fillDateRange(dailyCosts: DailyCost[]): DailyCost[] {
  if (dailyCosts.length === 0) {
    return []
  }

  const result: DailyCost[] = []
  const costMap = new Map(dailyCosts.map((dc) => [dc.date, dc]))

  const startDate = new Date(dailyCosts[0].date)
  const endDate = new Date(dailyCosts[dailyCosts.length - 1].date)

  const currentDate = new Date(startDate)
  while (currentDate <= endDate) {
    const dateKey = formatDate(currentDate)
    const existing = costMap.get(dateKey)

    if (existing) {
      result.push(existing)
    } else {
      result.push({
        date: dateKey,
        cost: 0,
        hours: 0,
        isComplete: false,
        hasMultipleRecords: false,
        recordCount: 0
      })
    }

    // 移动到下一天
    currentDate.setDate(currentDate.getDate() + 1)
  }

  return result
}

/**
 * 根据显示范围筛选每日费用数据
 * @param dailyCosts 完整的每日费用数据
 * @param displayRange 显示范围类型
 * @returns 筛选后的每日费用数据
 */
export function filterByDisplayRange(dailyCosts: DailyCost[], displayRange: string): DailyCost[] {
  if (dailyCosts.length === 0) {
    return []
  }

  // 如果是"全部"，直接返回
  if (displayRange === 'all' || !displayRange) {
    return dailyCosts
  }

  // 获取最后一条记录的日期作为结束日期
  let endDate = new Date(dailyCosts[dailyCosts.length - 1].date)

  let startDate: Date

  if (displayRange === 'recent7') {
    // 近7天：从结束日期向前推6天
    startDate = new Date(endDate)
    startDate.setDate(startDate.getDate() - 6)
  } else if (displayRange === 'recent30') {
    // 近30天：从结束日期向前推29天
    startDate = new Date(endDate)
    startDate.setDate(startDate.getDate() - 29)
  } else if (displayRange === 'currentMonth') {
    // 本月：从当月1日到当月最后一日
    const now = new Date()
    startDate = new Date(now.getFullYear(), now.getMonth(), 1)
    // 结束日期使用当月最后一日
    const nextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1)
    const lastDayOfMonth = new Date(nextMonth.getTime() - 1)
    endDate = lastDayOfMonth
  } else {
    // 默认返回全部
    return dailyCosts
  }

  // 筛选日期范围内的数据
  const startDateStr = formatDate(startDate)
  const endDateStr = formatDate(endDate)

  const filtered = dailyCosts.filter((dc) => {
    return dc.date >= startDateStr && dc.date <= endDateStr
  })

  // 如果筛选后为空，但范围内应该有数据，则填充空数据
  if (filtered.length === 0) {
    const result: DailyCost[] = []
    const currentDate = new Date(startDate)
    while (currentDate <= endDate) {
      result.push({
        date: formatDate(currentDate),
        cost: 0,
        hours: 0,
        isComplete: false,
        hasMultipleRecords: false,
        recordCount: 0
      })
      currentDate.setDate(currentDate.getDate() + 1)
    }
    return result
  }

  return filtered
}
