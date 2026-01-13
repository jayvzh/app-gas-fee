import {Button, ScrollView, Text, View} from '@tarojs/components'
import Taro, {useDidShow} from '@tarojs/taro'
import {useCallback, useMemo, useState} from 'react'
import {getAllGasRecords} from '@/db/api'
import type {DailyCost, GasRecord} from '@/db/types'
import {calculateDailyCosts, fillDateRange, filterByDisplayRange} from '@/utils/gasCalculator'

export default function Index() {
  const [records, setRecords] = useState<GasRecord[]>([])
  const [allDailyCosts, setAllDailyCosts] = useState<DailyCost[]>([]) // 存储完整的计算结果
  const [displayRange, setDisplayRange] = useState('recent30') // 显示范围，默认近30天
  const [recordsPerPage, setRecordsPerPage] = useState(10) // 每页显示条数
  const [currentPage, setCurrentPage] = useState(1) // 当前页码
  const [loading, setLoading] = useState(true)

  // 加载数据
  const loadData = useCallback(async () => {
    try {
      setLoading(true)
      const data = await getAllGasRecords()
      setRecords(data)

      // 计算每日费用（完整数据）
      if (data.length >= 2) {
        const costs = calculateDailyCosts(data)
        const filledCosts = fillDateRange(costs)
        setAllDailyCosts(filledCosts)
      } else {
        setAllDailyCosts([])
      }

      // 从本地存储加载显示范围设置
      const savedDisplayRange = Taro.getStorageSync('displayRange')
      if (savedDisplayRange) {
        setDisplayRange(savedDisplayRange)
      }

      // 从本地存储加载每页显示条数设置
      const savedRecordsPerPage = Taro.getStorageSync('recordsPerPage')
      if (savedRecordsPerPage) {
        setRecordsPerPage(Number(savedRecordsPerPage))
      }

      // 重置到第一页
      setCurrentPage(1)
    } catch (error) {
      console.error('加载数据失败:', error)
      Taro.showToast({
        title: '加载数据失败',
        icon: 'none',
        duration: 2000
      })
    } finally {
      setLoading(false)
    }
  }, [])

  // 根据显示范围筛选数据
  const dailyCosts = useMemo(() => {
    return filterByDisplayRange(allDailyCosts, displayRange)
  }, [allDailyCosts, displayRange])

  // 页面显示时加载数据
  useDidShow(() => {
    loadData()
  })

  // 格式化时间显示
  const formatDateTime = useCallback((datetime: string) => {
    const date = new Date(datetime)
    const month = String(date.getMonth() + 1).padStart(2, '0')
    const day = String(date.getDate()).padStart(2, '0')
    const hour = String(date.getHours()).padStart(2, '0')
    const minute = String(date.getMinutes()).padStart(2, '0')
    return `${month}-${day} ${hour}:${minute}`
  }, [])

  // 跳转到添加记录页
  const handleAddRecord = useCallback(() => {
    Taro.navigateTo({url: '/pages/add-record/index'})
  }, [])

  // 跳转到设置页
  const handleSettings = useCallback(() => {
    Taro.navigateTo({url: '/pages/settings/index'})
  }, [])

  // 跳转到编辑记录页
  const handleEditRecord = useCallback((id: string) => {
    Taro.navigateTo({url: `/pages/edit-record/index?id=${id}`})
  }, [])

  // 反转记录列表（最新的在前）
  const reversedRecords = useMemo(() => {
    return [...records].reverse()
  }, [records])

  // 分页相关计算
  const totalPages = useMemo(() => {
    return Math.ceil(reversedRecords.length / recordsPerPage)
  }, [reversedRecords.length, recordsPerPage])

  const paginatedRecords = useMemo(() => {
    const startIndex = (currentPage - 1) * recordsPerPage
    const endIndex = startIndex + recordsPerPage
    return reversedRecords.slice(startIndex, endIndex)
  }, [reversedRecords, currentPage, recordsPerPage])

  // 翻页处理
  const handlePrevPage = useCallback(() => {
    if (currentPage > 1) {
      setCurrentPage(currentPage - 1)
    }
  }, [currentPage])

  const handleNextPage = useCallback(() => {
    if (currentPage < totalPages) {
      setCurrentPage(currentPage + 1)
    }
  }, [currentPage, totalPages])

  // 计算柱状图的最大值（用于归一化高度）
  const maxCost = useMemo(() => {
    if (dailyCosts.length === 0) return 50
    const max = Math.max(...dailyCosts.map((dc) => dc.cost))
    // 从本地存储读取用户设置的上限，如果没有则使用计算值
    const savedMaxCost = Taro.getStorageSync('maxCost')
    if (savedMaxCost && Number(savedMaxCost) > 0) {
      return Number(savedMaxCost)
    }
    return Math.max(max, 10) // 至少10元，避免太小
  }, [dailyCosts])

  // 计算柱宽（根据显示天数动态调整）
  const barWidth = useMemo(() => {
    const dayCount = dailyCosts.length
    if (dayCount <= 7) {
      return 40 // 7天以内，柱宽40px
    }
    if (dayCount <= 14) {
      return 30 // 8-14天，柱宽30px
    }
    if (dayCount <= 30) {
      return 20 // 15-30天，柱宽20px
    }
    return 15 // 超过30天，柱宽15px
  }, [dailyCosts.length])

  // 格式化金额（根据显示天数决定小数位数）
  const formatCost = useCallback(
    (cost: number) => {
      const dayCount = dailyCosts.length
      if (dayCount > 7) {
        return cost.toFixed(1) // 超过7天，保留1位小数
      }
      return cost.toFixed(2) // 7天以内，保留2位小数
    },
    [dailyCosts.length]
  )

  return (
    <View className="min-h-screen bg-background">
      <ScrollView scrollY className="h-screen">
        {/* 图表区域 */}
        <View className="bg-card p-4 mb-2">
          <View className="flex items-center justify-between mb-3">
            <Text className="text-lg font-semibold text-foreground break-keep">每日燃气费用</Text>
            <View className="flex items-center gap-2">
              <View className="flex items-center gap-1">
                <View className="w-3 h-3 bg-primary rounded-sm" />
                <Text className="text-xs text-muted-foreground break-keep">完整日</Text>
              </View>
              <View className="flex items-center gap-1">
                <View className="w-3 h-3 bg-accent rounded-sm" />
                <Text className="text-xs text-muted-foreground break-keep">非完整日</Text>
              </View>
              <View className="flex items-center gap-1">
                <View className="w-3 h-3 rounded-sm" style={{backgroundColor: '#9333ea'}} />
                <Text className="text-xs text-muted-foreground break-keep">多次</Text>
              </View>
            </View>
          </View>

          {dailyCosts.length > 0 ? (
            <View>
              {/* Y轴标签 */}
              <View className="flex items-center mb-2">
                <Text className="text-xs text-muted-foreground break-keep">费用(元) 最高: {maxCost.toFixed(2)}</Text>
              </View>

              {/* 图表容器 - 水平滚动 */}
              <ScrollView scrollX scrollWithAnimation scrollIntoView="chart-end" className="w-full">
                <View
                  className="flex items-end gap-2 px-2 py-4"
                  style={{minWidth: `${dailyCosts.length * (barWidth + 8)}px`}}>
                  {dailyCosts.map((dc, index) => {
                    const heightPercent = (dc.cost / maxCost) * 100
                    // 颜色逻辑：
                    // 1. 有多次记录：紫色 (#9333ea)
                    // 2. 完整日：蓝色 (#0080ff)
                    // 3. 非完整日：橙色 (#ff9900)
                    let barColor = '#ff9900' // 默认橙色（非完整日）
                    if (dc.hasMultipleRecords) {
                      barColor = '#9333ea' // 紫色（多次记录）
                    } else if (dc.isComplete) {
                      barColor = '#0080ff' // 蓝色（完整日）
                    }

                    return (
                      <View
                        key={index}
                        id={index === dailyCosts.length - 1 ? 'chart-end' : undefined}
                        className="flex flex-col items-center"
                        style={{width: `${barWidth}px`}}>
                        {/* 数值标签 */}
                        <Text
                          className="text-xs mb-1 break-keep"
                          style={{color: barColor, fontSize: dailyCosts.length > 14 ? '9px' : '10px'}}>
                          {dc.cost < 0.01 ? '0' : formatCost(dc.cost)}
                        </Text>

                        {/* 柱子 */}
                        <View
                          className="w-full rounded-t"
                          style={{
                            height: `${Math.max(heightPercent * 2, 4)}px`,
                            maxHeight: '200px',
                            backgroundColor: barColor,
                            minHeight: dc.cost > 0 ? '4px' : '0px'
                          }}
                        />

                        {/* X轴标签 */}
                        <Text
                          className="text-xs mt-1 text-center"
                          style={{
                            fontSize: '9px',
                            color: '#666',
                            width: `${barWidth}px`,
                            wordBreak: 'break-all',
                            lineHeight: '1.2',
                            minHeight: '20px'
                          }}>
                          {dc.date.substring(5)}
                        </Text>
                      </View>
                    )
                  })}
                </View>
              </ScrollView>

              {/* 提示 */}
              <View className="mt-2">
                <Text className="text-xs text-muted-foreground break-keep">
                  左右滑动查看更多数据 · 首尾日为非完整日
                </Text>
              </View>
            </View>
          ) : (
            <View className="flex flex-col items-center justify-center py-16">
              <View className="i-mdi-chart-bar text-6xl text-muted-foreground mb-3" />
              <Text className="text-muted-foreground break-keep">
                {loading ? '加载中...' : '暂无数据，请至少添加两条记录'}
              </Text>
            </View>
          )}
        </View>

        {/* 记录列表 */}
        <View className="bg-card p-4">
          <View className="flex items-center justify-between mb-3">
            <Text className="text-lg font-semibold text-foreground break-keep">历史记录</Text>
            <Text className="text-sm text-muted-foreground break-keep">共 {records.length} 条</Text>
          </View>

          {paginatedRecords.length > 0 ? (
            <View>
              <View className="space-y-2">
                {paginatedRecords.map((record) => (
                  <View
                    key={record.id}
                    className="bg-secondary rounded-lg p-3 flex items-center justify-between"
                    onClick={() => handleEditRecord(record.id)}>
                    <View className="flex-1">
                      <View className="flex items-center gap-2 mb-1">
                        <View className="i-mdi-clock-outline text-base text-primary" />
                        <Text className="text-sm text-foreground break-keep">{formatDateTime(record.datetime)}</Text>
                      </View>
                      <View className="flex items-center gap-3">
                        <Text className="text-xs text-muted-foreground break-keep">
                          余额: {record.balance.toFixed(2)} 元
                        </Text>
                        {record.top_up > 0 && (
                          <Text className="text-xs text-accent break-keep">充值: +{record.top_up.toFixed(2)} 元</Text>
                        )}
                      </View>
                    </View>
                    <View className="i-mdi-chevron-right text-xl text-muted-foreground" />
                  </View>
                ))}
              </View>

              {/* 分页控件 */}
              {totalPages > 1 && (
                <View className="flex items-center justify-center gap-4 mt-4">
                  <View
                    className={`i-mdi-chevron-left text-2xl ${currentPage === 1 ? 'text-muted' : 'text-primary'}`}
                    onClick={handlePrevPage}
                  />
                  <Text className="text-sm text-foreground break-keep">
                    {currentPage} / {totalPages}
                  </Text>
                  <View
                    className={`i-mdi-chevron-right text-2xl ${currentPage === totalPages ? 'text-muted' : 'text-primary'}`}
                    onClick={handleNextPage}
                  />
                </View>
              )}
            </View>
          ) : (
            <View className="flex flex-col items-center justify-center py-12">
              <View className="i-mdi-file-document-outline text-6xl text-muted-foreground mb-3" />
              <Text className="text-muted-foreground break-keep">暂无记录</Text>
            </View>
          )}
        </View>

        {/* 底部占位 */}
        <View className="h-20" />
      </ScrollView>

      {/* 固定底部按钮 */}
      <View className="fixed bottom-0 left-0 right-0 p-4 bg-card border-t border-border">
        <View className="flex items-center gap-3">
          {/* 设置按钮 */}
          <Button
            className="flex-shrink-0 bg-secondary text-foreground py-4 px-6 rounded-xl break-keep text-base"
            size="default"
            onClick={handleSettings}>
            <View className="flex items-center justify-center gap-2">
              <View className="i-mdi-cog text-xl" />
              <Text className="break-keep">设置</Text>
            </View>
          </Button>

          {/* 添加记录按钮 */}
          <Button
            className="flex-1 bg-primary text-primary-foreground py-4 rounded-xl break-keep text-base"
            size="default"
            onClick={handleAddRecord}>
            <View className="flex items-center justify-center gap-2">
              <View className="i-mdi-plus text-xl" />
              <Text className="break-keep">添加记录</Text>
            </View>
          </Button>
        </View>
      </View>
    </View>
  )
}
