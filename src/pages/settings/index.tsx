import {Button, Input, Text, View} from '@tarojs/components'
import Taro from '@tarojs/taro'
import {useCallback, useState} from 'react'
import {deleteAllGasRecords, getAllGasRecords} from '@/db/api'
import {chooseAndReadCSV, downloadCSV, exportRecordsToCSV, importRecords, parseCSVToRecords} from '@/utils/importExport'

export default function Settings() {
  const [maxCost, setMaxCost] = useState('50')
  const [importing, setImporting] = useState(false)
  const [exporting, setExporting] = useState(false)

  // 清空所有记录
  const handleClearAll = useCallback(() => {
    Taro.showModal({
      title: '清空所有记录',
      content: '此操作将永久删除所有燃气记录和计算结果，删除后无法恢复，是否确认继续？',
      confirmText: '确认清空',
      cancelText: '取消',
      confirmColor: '#ff4444',
      success: async (res) => {
        if (res.confirm) {
          try {
            await deleteAllGasRecords()
            Taro.showToast({
              title: '已清空所有记录',
              icon: 'success',
              duration: 2000
            })
            // 延迟返回主页，让用户看到提示
            setTimeout(() => {
              Taro.navigateBack()
            }, 2000)
          } catch (error) {
            const errorMsg = error instanceof Error ? error.message : '清空失败'
            Taro.showToast({
              title: errorMsg,
              icon: 'error',
              duration: 2000
            })
          }
        }
      }
    })
  }, [])

  // 导出记录
  const handleExport = useCallback(async () => {
    if (exporting) return

    setExporting(true)
    try {
      const records = await getAllGasRecords()

      if (records.length === 0) {
        Taro.showToast({
          title: '暂无记录可导出',
          icon: 'none',
          duration: 2000
        })
        return
      }

      const csvContent = exportRecordsToCSV(records)
      const filename = `gas_records_${new Date().toISOString().substring(0, 10)}.csv`

      await downloadCSV(csvContent, filename)
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : '导出失败'
      Taro.showToast({
        title: errorMsg,
        icon: 'error',
        duration: 2000
      })
    } finally {
      setExporting(false)
    }
  }, [exporting])

  // 导入记录
  const handleImport = useCallback(async () => {
    if (importing) return

    setImporting(true)
    try {
      // 选择并读取文件
      const csvContent = await chooseAndReadCSV()

      // 解析 CSV
      const records = parseCSVToRecords(csvContent)

      if (records.length === 0) {
        Taro.showToast({
          title: 'CSV 文件为空',
          icon: 'none',
          duration: 2000
        })
        return
      }

      // 显示导入确认
      Taro.showModal({
        title: '确认导入',
        content: `将导入 ${records.length} 条记录，是否继续？`,
        success: async (res) => {
          if (res.confirm) {
            // 显示加载提示
            Taro.showLoading({
              title: '导入中...',
              mask: true
            })

            try {
              const result = await importRecords(records, (current, total) => {
                Taro.showLoading({
                  title: `导入中 ${current}/${total}`,
                  mask: true
                })
              })

              Taro.hideLoading()

              // 显示导入结果
              if (result.failed === 0) {
                Taro.showToast({
                  title: `成功导入 ${result.success} 条记录`,
                  icon: 'success',
                  duration: 2000
                })
                setTimeout(() => {
                  Taro.navigateBack()
                }, 2000)
              } else {
                Taro.showModal({
                  title: '导入完成',
                  content: `成功: ${result.success} 条\n失败: ${result.failed} 条\n\n${result.errors.slice(0, 3).join('\n')}`,
                  showCancel: false
                })
              }
            } catch (error) {
              Taro.hideLoading()
              const errorMsg = error instanceof Error ? error.message : '导入失败'
              Taro.showToast({
                title: errorMsg,
                icon: 'error',
                duration: 2000
              })
            }
          }
        }
      })
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : '读取文件失败'
      Taro.showToast({
        title: errorMsg,
        icon: 'error',
        duration: 2000
      })
    } finally {
      setImporting(false)
    }
  }, [importing])

  // 保存参数设置
  const handleSaveSettings = useCallback(() => {
    const value = Number.parseFloat(maxCost)
    if (Number.isNaN(value) || value <= 0) {
      Taro.showToast({
        title: '请输入有效的费用上限',
        icon: 'none',
        duration: 2000
      })
      return
    }

    // 保存到本地存储
    Taro.setStorageSync('maxCost', value)

    Taro.showToast({
      title: '设置已保存',
      icon: 'success',
      duration: 2000
    })

    // 返回主页并刷新
    setTimeout(() => {
      Taro.navigateBack()
    }, 2000)
  }, [maxCost])

  return (
    <View className="min-h-screen bg-background">
      <View className="p-4 space-y-4">
        {/* 数据管理 */}
        <View className="bg-card rounded-lg p-4">
          <Text className="text-lg font-semibold text-foreground mb-3 break-keep">数据管理</Text>

          <View className="space-y-2">
            <Button
              className="w-full bg-destructive text-white py-3 rounded-lg break-keep text-base"
              size="default"
              onClick={handleClearAll}>
              清空所有记录
            </Button>
            <Text className="text-xs text-muted-foreground break-keep">⚠️ 此操作将永久删除所有记录，无法恢复</Text>
          </View>
        </View>

        {/* 数据导入导出 */}
        <View className="bg-card rounded-lg p-4">
          <Text className="text-lg font-semibold text-foreground mb-3 break-keep">数据导入/导出</Text>

          <View className="space-y-2">
            <Button
              className="w-full bg-primary text-white py-3 rounded-lg break-keep text-base"
              size="default"
              onClick={handleExport}
              disabled={exporting}>
              {exporting ? '导出中...' : '导出记录 (CSV)'}
            </Button>

            <Button
              className="w-full bg-secondary text-foreground py-3 rounded-lg break-keep text-base"
              size="default"
              onClick={handleImport}
              disabled={importing}>
              {importing ? '导入中...' : '导入记录 (CSV)'}
            </Button>

            <Text className="text-xs text-muted-foreground break-keep">💡 导出的 CSV 文件可用于备份或跨设备迁移</Text>
          </View>
        </View>

        {/* 参数设置 */}
        <View className="bg-card rounded-lg p-4">
          <Text className="text-lg font-semibold text-foreground mb-3 break-keep">参数设置</Text>

          <View className="space-y-3">
            <View>
              <Text className="text-sm text-foreground mb-2 break-keep">每日费用上限（元）</Text>
              <View className="bg-input rounded border border-border px-3 py-2">
                <Input
                  type="digit"
                  value={maxCost}
                  onInput={(e) => setMaxCost(e.detail.value)}
                  placeholder="50"
                  className="w-full text-foreground"
                  style={{padding: 0, border: 'none', background: 'transparent'}}
                />
              </View>
              <Text className="text-xs text-muted-foreground mt-1 break-keep">用于控制图表 Y 轴最大值</Text>
            </View>

            <Button
              className="w-full bg-primary text-white py-3 rounded-lg break-keep text-base"
              size="default"
              onClick={handleSaveSettings}>
              保存设置
            </Button>
          </View>
        </View>

        {/* 预留功能 */}
        <View className="bg-card rounded-lg p-4">
          <Text className="text-lg font-semibold text-foreground mb-3 break-keep">更多设置</Text>

          <View className="space-y-2">
            <View className="flex items-center justify-between py-2">
              <Text className="text-sm text-foreground break-keep">图表默认显示天数</Text>
              <Text className="text-xs text-muted-foreground break-keep">即将支持</Text>
            </View>

            <View className="flex items-center justify-between py-2">
              <Text className="text-sm text-foreground break-keep">金额显示小数位数</Text>
              <Text className="text-xs text-muted-foreground break-keep">即将支持</Text>
            </View>

            <View className="flex items-center justify-between py-2">
              <Text className="text-sm text-foreground break-keep">完整日颜色规则</Text>
              <Text className="text-xs text-muted-foreground break-keep">即将支持</Text>
            </View>
          </View>
        </View>
      </View>
    </View>
  )
}
