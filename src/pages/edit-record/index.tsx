import {Button, Input, Text, View} from '@tarojs/components'
import Taro, {useDidShow, useRouter} from '@tarojs/taro'
import {useCallback, useState} from 'react'
import {deleteGasRecord, getGasRecordById, updateGasRecord} from '@/db/api'
import type {GasRecord} from '@/db/types'

export default function EditRecord() {
  const router = useRouter()
  const recordId = router.params.id || ''

  const [record, setRecord] = useState<GasRecord | null>(null)
  const [datetime, setDatetime] = useState('')
  const [balance, setBalance] = useState('')
  const [topUp, setTopUp] = useState('')
  const [loading, setLoading] = useState(false)
  const [deleting, setDeleting] = useState(false)

  // 加载记录数据
  const loadRecord = useCallback(async () => {
    if (!recordId) {
      Taro.showToast({
        title: '记录 ID 不存在',
        icon: 'none',
        duration: 2000
      })
      setTimeout(() => {
        Taro.navigateBack()
      }, 2000)
      return
    }

    try {
      const data = await getGasRecordById(recordId)
      if (!data) {
        Taro.showToast({
          title: '记录不存在',
          icon: 'none',
          duration: 2000
        })
        setTimeout(() => {
          Taro.navigateBack()
        }, 2000)
        return
      }

      setRecord(data)

      // 格式化日期时间为 YYYY-MM-DD HH:mm
      const date = new Date(data.datetime)
      const year = date.getFullYear()
      const month = String(date.getMonth() + 1).padStart(2, '0')
      const day = String(date.getDate()).padStart(2, '0')
      const hour = String(date.getHours()).padStart(2, '0')
      const minute = String(date.getMinutes()).padStart(2, '0')
      setDatetime(`${year}-${month}-${day} ${hour}:${minute}`)

      setBalance(data.balance.toString())
      setTopUp(data.top_up.toString())
    } catch (error) {
      console.error('加载记录失败:', error)
      Taro.showToast({
        title: '加载记录失败',
        icon: 'none',
        duration: 2000
      })
    }
  }, [recordId])

  useDidShow(() => {
    loadRecord()
  })

  // 提交更新
  const handleUpdate = useCallback(async () => {
    if (!record) return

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

      await updateGasRecord(record.id, {
        datetime: dateObj.toISOString(),
        balance: balanceNum,
        top_up: topUpNum
      })

      Taro.showToast({
        title: '更新成功',
        icon: 'success',
        duration: 1500
      })

      setTimeout(() => {
        Taro.navigateBack()
      }, 1500)
    } catch (error) {
      console.error('更新记录失败:', error)
      Taro.showToast({
        title: error instanceof Error ? error.message : '更新失败',
        icon: 'none',
        duration: 2000
      })
      setLoading(false)
    }
  }, [record, datetime, balance, topUp])

  // 删除记录
  const handleDelete = useCallback(async () => {
    if (!record) return

    Taro.showModal({
      title: '确认删除',
      content: '确定要删除这条记录吗？删除后无法恢复。',
      success: async (res) => {
        if (res.confirm) {
          try {
            setDeleting(true)

            await deleteGasRecord(record.id)

            Taro.showToast({
              title: '删除成功',
              icon: 'success',
              duration: 1500
            })

            setTimeout(() => {
              Taro.navigateBack()
            }, 1500)
          } catch (error) {
            console.error('删除记录失败:', error)
            Taro.showToast({
              title: error instanceof Error ? error.message : '删除失败',
              icon: 'none',
              duration: 2000
            })
            setDeleting(false)
          }
        }
      }
    })
  }, [record])

  if (!record) {
    return (
      <View className="min-h-screen bg-background flex items-center justify-center">
        <Text className="text-muted-foreground break-keep">加载中...</Text>
      </View>
    )
  }

  return (
    <View className="min-h-screen bg-background">
      {/* 顶部导航栏 */}
      <View className="sticky top-0 bg-background border-b border-border z-10">
        <View className="flex items-center px-4 py-3">
          <View
            className="i-mdi-arrow-left text-2xl text-foreground cursor-pointer"
            onClick={() => Taro.navigateBack()}
          />
          <Text className="text-lg font-semibold text-foreground ml-3 break-keep">编辑燃气记录</Text>
        </View>
      </View>

      {/* 表单内容 */}
      <View className="p-4">
        <View className="bg-card rounded-xl p-5 shadow-card">
          {/* 日期时间 */}
          <View className="mb-5">
            <Text className="text-sm text-foreground mb-2 block break-keep">日期时间 *</Text>
            <View className="bg-input rounded-lg border border-border px-3 py-2">
              <Input
                className="w-full text-foreground"
                style={{padding: 0, border: 'none', background: 'transparent'}}
                type="text"
                placeholder="YYYY-MM-DD HH:mm"
                value={datetime}
                onInput={(e) => setDatetime(e.detail.value)}
                disabled={loading || deleting}
              />
            </View>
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
                disabled={loading || deleting}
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
                disabled={loading || deleting}
              />
            </View>
          </View>

          {/* 按钮组 */}
          <View className="space-y-3">
            <Button
              className="w-full bg-primary text-primary-foreground py-4 rounded-xl break-keep text-base"
              size="default"
              onClick={loading || deleting ? undefined : handleUpdate}>
              {loading ? '更新中...' : '更新'}
            </Button>

            <Button
              className="w-full bg-destructive text-destructive-foreground py-4 rounded-xl break-keep text-base"
              size="default"
              onClick={loading || deleting ? undefined : handleDelete}>
              {deleting ? '删除中...' : '删除记录'}
            </Button>
          </View>
        </View>
      </View>
    </View>
  )
}
