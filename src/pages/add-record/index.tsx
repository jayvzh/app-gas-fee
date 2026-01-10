import {Button, Input, Text, View} from '@tarojs/components'
import Taro from '@tarojs/taro'
import {useCallback, useState} from 'react'
import {addGasRecord} from '@/db/api'

export default function AddRecord() {
  // 获取当前时间（格式化为 YYYY-MM-DD HH:mm）
  const getCurrentDateTime = useCallback(() => {
    const now = new Date()
    const year = now.getFullYear()
    const month = String(now.getMonth() + 1).padStart(2, '0')
    const day = String(now.getDate()).padStart(2, '0')
    const hour = String(now.getHours()).padStart(2, '0')
    const minute = String(now.getMinutes()).padStart(2, '0')
    return `${year}-${month}-${day} ${hour}:${minute}`
  }, [])

  const [datetime, setDatetime] = useState(getCurrentDateTime()) // 默认当前时间
  const [balance, setBalance] = useState('')
  const [topUp, setTopUp] = useState('')
  const [loading, setLoading] = useState(false)

  // 选择日期
  const _handleDateChange = useCallback(() => {
    Taro.showModal({
      title: '提示',
      content: '请手动输入日期时间，格式：YYYY-MM-DD HH:mm',
      showCancel: false
    })
  }, [])

  // 使用当前时间
  const handleUseCurrentTime = useCallback(() => {
    setDatetime(getCurrentDateTime())
  }, [getCurrentDateTime])

  // 提交表单
  const handleSubmit = useCallback(async () => {
    // 验证输入
    if (!datetime.trim()) {
      Taro.showToast({
        title: '请输入日期时间',
        icon: 'none',
        duration: 2000
      })
      return
    }

    if (!balance.trim()) {
      Taro.showToast({
        title: '请输入燃气余额',
        icon: 'none',
        duration: 2000
      })
      return
    }

    const balanceNum = Number.parseFloat(balance)
    if (Number.isNaN(balanceNum) || balanceNum < 0) {
      Taro.showToast({
        title: '余额必须为非负数',
        icon: 'none',
        duration: 2000
      })
      return
    }

    const topUpNum = topUp.trim() ? Number.parseFloat(topUp) : 0
    if (Number.isNaN(topUpNum) || topUpNum < 0) {
      Taro.showToast({
        title: '充值金额必须为非负数',
        icon: 'none',
        duration: 2000
      })
      return
    }

    // 验证日期时间格式并转换为 ISO 8601
    const dateTimeRegex = /^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})$/
    const match = datetime.match(dateTimeRegex)
    if (!match) {
      Taro.showToast({
        title: '日期时间格式错误',
        icon: 'none',
        duration: 2000
      })
      return
    }

    const [, year, month, day, hour, minute] = match
    const dateObj = new Date(
      Number.parseInt(year, 10),
      Number.parseInt(month, 10) - 1,
      Number.parseInt(day, 10),
      Number.parseInt(hour, 10),
      Number.parseInt(minute, 10)
    )

    // 验证日期是否有效
    if (Number.isNaN(dateObj.getTime())) {
      Taro.showToast({
        title: '日期时间无效',
        icon: 'none',
        duration: 2000
      })
      return
    }

    // 验证时间不得晚于当前时间
    if (dateObj.getTime() > Date.now()) {
      Taro.showToast({
        title: '时间不能晚于当前时间',
        icon: 'none',
        duration: 2000
      })
      return
    }

    try {
      setLoading(true)

      await addGasRecord({
        datetime: dateObj.toISOString(),
        balance: balanceNum,
        top_up: topUpNum
      })

      Taro.showToast({
        title: '添加成功',
        icon: 'success',
        duration: 1500
      })

      // 延迟返回，让用户看到成功提示
      setTimeout(() => {
        Taro.navigateBack()
      }, 1500)
    } catch (error) {
      console.error('添加记录失败:', error)
      Taro.showToast({
        title: error instanceof Error ? error.message : '添加失败',
        icon: 'none',
        duration: 2000
      })
      setLoading(false)
    }
  }, [datetime, balance, topUp])

  return (
    <View className="min-h-screen bg-background">
      {/* 顶部导航栏 */}
      <View className="sticky top-0 bg-background border-b border-border z-10">
        <View className="flex items-center px-4 py-3">
          <View
            className="i-mdi-arrow-left text-2xl text-foreground cursor-pointer"
            onClick={() => Taro.navigateBack()}
          />
          <Text className="text-lg font-semibold text-foreground ml-3 break-keep">添加燃气记录</Text>
        </View>
      </View>

      {/* 表单内容 */}
      <View className="p-4">
        <View className="bg-card rounded-xl p-5 shadow-card">
          {/* 日期时间 */}
          <View className="mb-5">
            <Text className="text-sm text-foreground mb-2 block break-keep">
              日期时间 * <Text className="text-xs text-muted-foreground">（YYYY-MM-DD HH:mm）</Text>
            </Text>
            <View className="bg-input rounded-lg border border-border px-3 py-2">
              <Input
                className="w-full text-foreground"
                style={{padding: 0, border: 'none', background: 'transparent'}}
                type="text"
                placeholder="YYYY-MM-DD HH:mm"
                value={datetime}
                onInput={(e) => setDatetime(e.detail.value)}
                disabled={loading}
              />
            </View>
            <Button
              className="mt-2 w-full bg-secondary text-secondary-foreground py-2 rounded-lg break-keep text-sm"
              size="default"
              onClick={handleUseCurrentTime}
              disabled={loading}>
              使用当前时间
            </Button>
          </View>

          {/* 燃气余额 */}
          <View className="mb-5">
            <Text className="text-sm text-foreground mb-2 block break-keep">燃气余额（元）*</Text>
            <View className="bg-input rounded-lg border border-border px-3 py-2">
              <Input
                className="w-full text-foreground"
                style={{padding: 0, border: 'none', background: 'transparent'}}
                type="digit"
                placeholder="请输入燃气余额"
                value={balance}
                onInput={(e) => setBalance(e.detail.value)}
                disabled={loading}
              />
            </View>
          </View>

          {/* 充值金额 */}
          <View className="mb-6">
            <Text className="text-sm text-foreground mb-2 block break-keep">充值金额（元）</Text>
            <View className="bg-input rounded-lg border border-border px-3 py-2">
              <Input
                className="w-full text-foreground"
                style={{padding: 0, border: 'none', background: 'transparent'}}
                type="digit"
                placeholder="如有充值请输入，默认为 0"
                value={topUp}
                onInput={(e) => setTopUp(e.detail.value)}
                disabled={loading}
              />
            </View>
          </View>

          {/* 提交按钮 */}
          <Button
            className="w-full bg-primary text-primary-foreground py-4 rounded-xl break-keep text-base"
            size="default"
            onClick={loading ? undefined : handleSubmit}>
            {loading ? '提交中...' : '提交'}
          </Button>
        </View>

        {/* 说明 */}
        <View className="mt-4 bg-muted rounded-lg p-4">
          <View className="flex items-start gap-2 mb-2">
            <View className="i-mdi-information-outline text-lg text-primary mt-0.5" />
            <Text className="text-sm text-muted-foreground break-keep flex-1">
              日期时间格式：年-月-日 时:分，例如：2026-01-07 08:30
            </Text>
          </View>
          <View className="flex items-start gap-2 mb-2">
            <View className="i-mdi-information-outline text-lg text-primary mt-0.5" />
            <Text className="text-sm text-muted-foreground break-keep flex-1">燃气余额：当前燃气表显示的剩余金额</Text>
          </View>
          <View className="flex items-start gap-2">
            <View className="i-mdi-information-outline text-lg text-primary mt-0.5" />
            <Text className="text-sm text-muted-foreground break-keep flex-1">
              充值金额：如果在此时间点之前刚充值，请填写充值金额，否则填 0 或留空
            </Text>
          </View>
        </View>
      </View>
    </View>
  )
}
