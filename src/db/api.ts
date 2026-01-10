// 燃气记录数据库操作 API

import {supabase} from '@/client/supabase'
import type {AddGasRecordInput, GasRecord, UpdateGasRecordInput} from './types'

/**
 * 获取所有燃气记录，按时间升序排列
 */
export async function getAllGasRecords(): Promise<GasRecord[]> {
  const {data, error} = await supabase.from('gas_records').select('*').order('datetime', {ascending: true})

  if (error) {
    console.error('获取燃气记录失败:', error)
    throw new Error(`获取燃气记录失败: ${error.message}`)
  }

  return data || []
}

/**
 * 根据 ID 获取单条燃气记录
 */
export async function getGasRecordById(id: string): Promise<GasRecord | null> {
  const {data, error} = await supabase.from('gas_records').select('*').eq('id', id)

  if (error) {
    console.error('获取燃气记录失败:', error)
    throw new Error(`获取燃气记录失败: ${error.message}`)
  }

  return data && data.length > 0 ? data[0] : null
}

/**
 * 添加新的燃气记录
 */
export async function addGasRecord(input: AddGasRecordInput): Promise<GasRecord> {
  // 验证数据
  if (input.balance < 0) {
    throw new Error('余额不能为负数')
  }
  if (input.top_up < 0) {
    throw new Error('充值金额不能为负数')
  }

  const {data, error} = await supabase
    .from('gas_records')
    .insert({
      datetime: input.datetime,
      balance: input.balance,
      top_up: input.top_up
    })
    .select()
    .maybeSingle()

  if (error) {
    console.error('添加燃气记录失败:', error)
    if (error.code === '23505') {
      throw new Error('该时间点已存在记录，请选择其他时间')
    }
    throw new Error(`添加燃气记录失败: ${error.message}`)
  }

  if (!data) {
    throw new Error('添加燃气记录失败：未返回数据')
  }

  return data
}

/**
 * 更新燃气记录
 */
export async function updateGasRecord(id: string, input: UpdateGasRecordInput): Promise<GasRecord> {
  // 验证数据
  if (input.balance !== undefined && input.balance < 0) {
    throw new Error('余额不能为负数')
  }
  if (input.top_up !== undefined && input.top_up < 0) {
    throw new Error('充值金额不能为负数')
  }

  const {data, error} = await supabase.from('gas_records').update(input).eq('id', id).select().maybeSingle()

  if (error) {
    console.error('更新燃气记录失败:', error)
    if (error.code === '23505') {
      throw new Error('该时间点已存在记录，请选择其他时间')
    }
    throw new Error(`更新燃气记录失败: ${error.message}`)
  }

  if (!data) {
    throw new Error('更新燃气记录失败：记录不存在')
  }

  return data
}

/**
 * 删除燃气记录
 */
export async function deleteGasRecord(id: string): Promise<void> {
  const {error} = await supabase.from('gas_records').delete().eq('id', id)

  if (error) {
    console.error('删除燃气记录失败:', error)
    throw new Error(`删除燃气记录失败: ${error.message}`)
  }
}

/**
 * 清空所有记录
 */
export async function deleteAllGasRecords(): Promise<void> {
  const {error} = await supabase.from('gas_records').delete().neq('id', '00000000-0000-0000-0000-000000000000')

  if (error) {
    console.error('清空所有记录失败:', error)
    throw new Error(`清空所有记录失败: ${error.message}`)
  }
}
