import {Button, Canvas, ScrollView, Text, View} from '@tarojs/components'
import Taro, {useDidShow} from '@tarojs/taro'
// @ts-expect-error
import * as echarts from 'echarts-for-weixin/echarts'
import {useCallback, useEffect, useMemo, useState} from 'react'
import {getAllGasRecords} from '@/db/api'
import type {DailyCost, GasRecord} from '@/db/types'
import {calculateDailyCosts, fillDateRange} from '@/utils/gasCalculator'

export default function Index() {
  const [records, setRecords] = useState<GasRecord[]>([])
  const [dailyCosts, setDailyCosts] = useState<DailyCost[]>([])
  const [loading, setLoading] = useState(true)
  const [chartInstance, setChartInstance] = useState<any>(null)

  // 加载数据
  const loadData = useCallback(async () => {
    try {
      setLoading(true)
      const data = await getAllGasRecords()
      setRecords(data)

      // 计算每日费用
      if (data.length >= 2) {
        const costs = calculateDailyCosts(data)
        const filledCosts = fillDateRange(costs)
        setDailyCosts(filledCosts)
      } else {
        setDailyCosts([])
      }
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

  // 页面显示时加载数据
  useDidShow(() => {
    loadData()
  })

  // 初始化图表
  useEffect(() => {
    if (dailyCosts.length === 0) return

    const query = Taro.createSelectorQuery()
    query
      .select('#chart-container')
      .fields({node: true, size: true})
      .exec((res) => {
        if (!res || !res[0]) return

        const canvas = res[0].node
        const ctx = canvas.getContext('2d')

        const dpr = Taro.getSystemInfoSync().pixelRatio
        canvas.width = res[0].width * dpr
        canvas.height = res[0].height * dpr
        ctx.scale(dpr, dpr)

        const chart = echarts.init(canvas, null, {
          width: res[0].width,
          height: res[0].height,
          devicePixelRatio: dpr
        })

        setChartInstance(chart)
      })
  }, [dailyCosts])

  // 更新图表数据
  useEffect(() => {
    if (!chartInstance || dailyCosts.length === 0) return

    const dates = dailyCosts.map((dc) => dc.date.substring(5)) // MM-DD
    const costs = dailyCosts.map((dc) => dc.cost)
    const colors = dailyCosts.map((dc) => (dc.isComplete ? '#0080ff' : '#ff9900'))

    const option = {
      grid: {
        left: 50,
        right: 20,
        top: 40,
        bottom: 30
      },
      xAxis: {
        type: 'category',
        data: dates,
        axisLabel: {
          fontSize: 10,
          color: '#666'
        }
      },
      yAxis: {
        type: 'value',
        name: '费用(元)',
        min: 0,
        max: 50,
        axisLabel: {
          fontSize: 10,
          color: '#666'
        },
        nameTextStyle: {
          fontSize: 11,
          color: '#666'
        }
      },
      series: [
        {
          type: 'bar',
          data: costs.map((cost, index) => ({
            value: cost,
            itemStyle: {
              color: colors[index]
            }
          })),
          label: {
            show: true,
            position: 'top',
            fontSize: 9,
            formatter: (params) => {
              const val = params.value as number
              return val < 0.01 ? '0' : val.toFixed(2)
            }
          },
          barWidth: '60%'
        }
      ],
      dataZoom: [
        {
          type: 'inside',
          start: Math.max(0, ((dailyCosts.length - 14) / dailyCosts.length) * 100),
          end: 100
        }
      ]
    }

    chartInstance.setOption(option)
  }, [chartInstance, dailyCosts])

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

  // 跳转到编辑记录页
  const handleEditRecord = useCallback((id: string) => {
    Taro.navigateTo({url: `/pages/edit-record/index?id=${id}`})
  }, [])

  // 反转记录列表（最新的在前）
  const reversedRecords = useMemo(() => {
    return [...records].reverse()
  }, [records])

  return (
    <View className="min-h-screen bg-background">
      <ScrollView scrollY className="h-screen">
        {/* 图表区域 */}
        <View className="bg-card p-4 mb-2">
          <View className="flex items-center justify-between mb-3">
            <Text className="text-lg font-semibold text-foreground break-keep">每日燃气费用</Text>
            <View className="flex items-center gap-3">
              <View className="flex items-center gap-1">
                <View className="w-3 h-3 bg-primary rounded-sm" />
                <Text className="text-xs text-muted-foreground break-keep">完整日</Text>
              </View>
              <View className="flex items-center gap-1">
                <View className="w-3 h-3 bg-accent rounded-sm" />
                <Text className="text-xs text-muted-foreground break-keep">非完整日</Text>
              </View>
            </View>
          </View>

          {dailyCosts.length > 0 ? (
            <Canvas
              id="chart-container"
              type="2d"
              canvasId="chart-container"
              style={{width: '100%', height: '300px'}}
            />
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

          {reversedRecords.length > 0 ? (
            <View className="space-y-2">
              {reversedRecords.map((record) => (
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
        <Button
          className="w-full bg-primary text-primary-foreground py-4 rounded-xl break-keep text-base"
          size="default"
          onClick={handleAddRecord}>
          <View className="flex items-center justify-center gap-2">
            <View className="i-mdi-plus text-xl" />
            <Text className="break-keep">添加记录</Text>
          </View>
        </Button>
      </View>
    </View>
  )
}
