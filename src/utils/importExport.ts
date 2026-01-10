// 数据导入导出工具函数

import Taro from '@tarojs/taro'
import {addGasRecord} from '@/db/api'
import type {AddGasRecordInput, GasRecord} from '@/db/types'

/**
 * 导出记录为 CSV 格式
 */
export function exportRecordsToCSV(records: GasRecord[]): string {
  if (records.length === 0) {
    return ''
  }

  // CSV 表头
  const header = 'datetime,balance,top_up\n'

  // CSV 数据行
  const rows = records.map((record) => {
    const datetime = record.datetime.replace('T', ' ').substring(0, 16) // 格式化为 YYYY-MM-DD HH:mm
    return `${datetime},${record.balance},${record.top_up}`
  })

  return header + rows.join('\n')
}

/**
 * 下载 CSV 文件（微信小程序环境）
 */
export async function downloadCSV(csvContent: string, filename: string): Promise<void> {
  try {
    // 在微信小程序中，需要先将内容写入临时文件
    const fs = Taro.getFileSystemManager()
    const filePath = `${Taro.env.USER_DATA_PATH}/${filename}`

    // 写入文件
    fs.writeFileSync(filePath, csvContent, 'utf8')

    // 分享文件
    await Taro.shareFileMessage({
      filePath,
      fileName: filename
    })

    Taro.showToast({
      title: '文件已生成，请分享保存',
      icon: 'success',
      duration: 2000
    })
  } catch (error) {
    console.error('下载 CSV 失败:', error)
    throw new Error('导出失败，请重试')
  }
}

/**
 * 从 CSV 内容解析记录
 */
export function parseCSVToRecords(csvContent: string): AddGasRecordInput[] {
  const lines = csvContent.trim().split('\n')

  if (lines.length < 2) {
    throw new Error('CSV 文件为空或格式不正确')
  }

  // 检查表头
  const header = lines[0].toLowerCase()
  if (!header.includes('datetime') || !header.includes('balance') || !header.includes('top_up')) {
    throw new Error('CSV 文件缺少必需字段：datetime, balance, top_up')
  }

  const records: AddGasRecordInput[] = []

  // 解析数据行（跳过表头）
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim()
    if (!line) continue

    const parts = line.split(',')
    if (parts.length < 3) {
      throw new Error(`第 ${i + 1} 行格式不正确`)
    }

    const datetime = parts[0].trim()
    const balance = Number.parseFloat(parts[1].trim())
    const topUp = Number.parseFloat(parts[2].trim())

    // 验证数据
    if (!datetime) {
      throw new Error(`第 ${i + 1} 行：时间不能为空`)
    }

    if (Number.isNaN(balance) || balance < 0) {
      throw new Error(`第 ${i + 1} 行：余额必须为非负数`)
    }

    if (Number.isNaN(topUp) || topUp < 0) {
      throw new Error(`第 ${i + 1} 行：充值金额必须为非负数`)
    }

    // 转换为 ISO 格式
    let isoDatetime = datetime
    if (!datetime.includes('T')) {
      isoDatetime = datetime.replace(' ', 'T')
    }
    if (!datetime.includes('+') && !datetime.includes('Z')) {
      isoDatetime += ':00+08:00'
    }

    records.push({
      datetime: isoDatetime,
      balance,
      top_up: topUp
    })
  }

  // 按 datetime 升序排序
  records.sort((a, b) => new Date(a.datetime).getTime() - new Date(b.datetime).getTime())

  return records
}

/**
 * 从直接输入的文本解析记录（不需要表头）
 * 格式：每行一条记录，格式为 datetime,balance,top_up
 * 例如：2025-12-24 19:06,898.13,0
 */
export function parseDirectInputToRecords(textContent: string): AddGasRecordInput[] {
  const lines = textContent.trim().split('\n')

  if (lines.length === 0) {
    throw new Error('输入内容为空')
  }

  const records: AddGasRecordInput[] = []

  // 解析每一行
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    if (!line) continue // 跳过空行

    const parts = line.split(',')
    if (parts.length < 3) {
      throw new Error(`第 ${i + 1} 行格式不正确，应为：日期时间,余额,充值金额`)
    }

    const datetime = parts[0].trim()
    const balance = Number.parseFloat(parts[1].trim())
    const topUp = Number.parseFloat(parts[2].trim())

    // 验证数据
    if (!datetime) {
      throw new Error(`第 ${i + 1} 行：时间不能为空`)
    }

    if (Number.isNaN(balance) || balance < 0) {
      throw new Error(`第 ${i + 1} 行：余额必须为非负数`)
    }

    if (Number.isNaN(topUp) || topUp < 0) {
      throw new Error(`第 ${i + 1} 行：充值金额必须为非负数`)
    }

    // 转换为 ISO 格式
    let isoDatetime = datetime
    if (!datetime.includes('T')) {
      isoDatetime = datetime.replace(' ', 'T')
    }
    if (!datetime.includes('+') && !datetime.includes('Z')) {
      isoDatetime += ':00+08:00'
    }

    records.push({
      datetime: isoDatetime,
      balance,
      top_up: topUp
    })
  }

  if (records.length === 0) {
    throw new Error('没有找到有效的记录')
  }

  // 按 datetime 升序排序
  records.sort((a, b) => new Date(a.datetime).getTime() - new Date(b.datetime).getTime())

  return records
}

/**
 * 选择并读取 CSV 文件（适配微信小程序）
 */
export async function chooseAndReadCSV(): Promise<string> {
  try {
    // 使用微信小程序的文件选择 API
    const res = await Taro.chooseMessageFile({
      count: 1,
      type: 'file',
      extension: ['csv', 'txt']
    })

    if (!res.tempFiles || res.tempFiles.length === 0) {
      throw new Error('未选择文件')
    }

    const file = res.tempFiles[0]
    const filePath = file.path

    // 读取文件内容（使用异步方式）
    const fs = Taro.getFileSystemManager()
    const fileContent = await new Promise<string>((resolve, reject) => {
      fs.readFile({
        filePath,
        encoding: 'utf8',
        success: (readRes) => {
          resolve(readRes.data as string)
        },
        fail: (error) => {
          console.error('读取文件失败:', error)
          reject(new Error('读取文件内容失败'))
        }
      })
    })

    return fileContent
  } catch (error) {
    console.error('选择或读取文件失败:', error)
    if (error instanceof Error) {
      throw error
    }
    throw new Error('选择文件失败，请重试')
  }
}

/**
 * 导入记录（批量添加）
 */
export async function importRecords(
  records: AddGasRecordInput[],
  onProgress?: (current: number, total: number) => void
): Promise<{success: number; failed: number; errors: string[]}> {
  let success = 0
  let failed = 0
  const errors: string[] = []

  for (let i = 0; i < records.length; i++) {
    try {
      await addGasRecord(records[i])
      success++
    } catch (error) {
      failed++
      const errorMsg = error instanceof Error ? error.message : '未知错误'
      errors.push(`第 ${i + 1} 条记录导入失败: ${errorMsg}`)
    }

    // 报告进度
    if (onProgress) {
      onProgress(i + 1, records.length)
    }
  }

  return {success, failed, errors}
}
