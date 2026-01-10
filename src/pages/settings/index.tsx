import {Button, Input, Radio, RadioGroup, Text, Textarea, View} from '@tarojs/components'
import Taro, {useDidShow} from '@tarojs/taro'
import {useCallback, useState} from 'react'
import {deleteAllGasRecords, getAllGasRecords} from '@/db/api'
import {
  chooseAndReadCSV,
  downloadCSV,
  exportRecordsToCSV,
  importRecords,
  parseCSVToRecords,
  parseDirectInputToRecords
} from '@/utils/importExport'

export default function Settings() {
  const [maxCost, setMaxCost] = useState('50')
  const [displayRange, setDisplayRange] = useState('recent30') // 默认近30天
  const [recordsPerPage, setRecordsPerPage] = useState('10') // 历史记录每页显示条数
  const [importing, setImporting] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [recordCount, setRecordCount] = useState(0)
  const [isExampleData, setIsExampleData] = useState(false)
  const [showDirectImport, setShowDirectImport] = useState(false) // 显示直接导入对话框
  const [directImportText, setDirectImportText] = useState('') // 直接导入的文本内容

  // 加载设置和记录数量
  useDidShow(() => {
    // 从本地存储加载设置
    const savedMaxCost = Taro.getStorageSync('maxCost')
    const savedDisplayRange = Taro.getStorageSync('displayRange')
    const savedRecordsPerPage = Taro.getStorageSync('recordsPerPage')

    if (savedMaxCost) {
      setMaxCost(String(savedMaxCost))
    }
    if (savedDisplayRange) {
      setDisplayRange(savedDisplayRange)
    }
    if (savedRecordsPerPage) {
      setRecordsPerPage(String(savedRecordsPerPage))
    }

    // 加载记录数量
    loadRecordCount()
  })

  // 加载记录数量
  const loadRecordCount = useCallback(async () => {
    try {
      const records = await getAllGasRecords()
      setRecordCount(records.length)

      // 判断是否为示例数据（记录数量为3且日期在2026-01-05到2026-01-07之间）
      if (records.length === 3) {
        const dates = records.map((r) => r.datetime.substring(0, 10))
        const isExample = dates.includes('2026-01-05') && dates.includes('2026-01-06') && dates.includes('2026-01-07')
        setIsExampleData(isExample)
      } else {
        setIsExampleData(false)
      }
    } catch (error) {
      console.error('加载记录数量失败:', error)
    }
  }, [])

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
  const _handleExport = useCallback(async () => {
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
  const _handleImport = useCallback(async () => {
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

    const perPage = Number.parseInt(recordsPerPage, 10)
    if (Number.isNaN(perPage) || perPage <= 0) {
      Taro.showToast({
        title: '请选择有效的每页条数',
        icon: 'none',
        duration: 2000
      })
      return
    }

    // 保存到本地存储
    Taro.setStorageSync('maxCost', value)
    Taro.setStorageSync('displayRange', displayRange)
    Taro.setStorageSync('recordsPerPage', perPage)

    Taro.showToast({
      title: '设置已保存',
      icon: 'success',
      duration: 2000
    })

    // 返回主页并刷新
    setTimeout(() => {
      Taro.navigateBack()
    }, 2000)
  }, [maxCost, displayRange, recordsPerPage])

  // 重新计算/刷新图表
  const handleRefresh = useCallback(() => {
    Taro.showToast({
      title: '正在刷新...',
      icon: 'loading',
      duration: 1000
    })

    setTimeout(() => {
      Taro.showToast({
        title: '刷新完成',
        icon: 'success',
        duration: 1500
      })
      // 返回主页触发重新加载
      setTimeout(() => {
        Taro.navigateBack()
      }, 1500)
    }, 1000)
  }, [])

  // 打开直接导入对话框
  const handleOpenDirectImport = useCallback(() => {
    setDirectImportText('')
    setShowDirectImport(true)
  }, [])

  // 关闭直接导入对话框
  const handleCloseDirectImport = useCallback(() => {
    setShowDirectImport(false)
    setDirectImportText('')
  }, [])

  // 执行直接导入
  const handleConfirmDirectImport = useCallback(async () => {
    if (!directImportText.trim()) {
      Taro.showToast({
        title: '请输入数据',
        icon: 'none',
        duration: 2000
      })
      return
    }

    try {
      // 解析输入的文本
      const records = parseDirectInputToRecords(directImportText)

      // 二次确认
      const confirmRes = await Taro.showModal({
        title: '确认导入',
        content: `将导入 ${records.length} 条记录，是否继续？`,
        confirmText: '导入',
        cancelText: '取消'
      })

      if (confirmRes.confirm) {
        Taro.showLoading({title: '正在导入...'})

        // 执行导入
        const result = await importRecords(records)

        Taro.hideLoading()

        // 关闭对话框
        setShowDirectImport(false)
        setDirectImportText('')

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
      }
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : '解析失败'
      Taro.showToast({
        title: errorMsg,
        icon: 'none',
        duration: 2000
      })
    }
  }, [directImportText])

  return (
    <View className="min-h-screen bg-background">
      {/* 顶部导航栏 */}
      <View className="sticky top-0 bg-background border-b border-border z-10">
        <View className="flex items-center px-4 py-3">
          <View
            className="i-mdi-arrow-left text-2xl text-foreground cursor-pointer"
            onClick={() => Taro.navigateBack()}
          />
          <Text className="text-lg font-semibold text-foreground ml-3 break-keep">设置</Text>
        </View>
      </View>

      <View className="p-4 space-y-4">
        {/* 示例数据说明 */}
        {isExampleData && (
          <View className="bg-accent/10 border border-accent rounded-lg p-4">
            <View className="flex items-start gap-2 mb-2">
              <View className="i-mdi-information text-xl text-accent flex-shrink-0" />
              <Text className="text-sm font-semibold text-accent break-keep">当前为示例数据</Text>
            </View>
            <Text className="text-xs text-muted-foreground break-keep">
              这些数据仅用于展示应用效果。当您首次添加真实记录或清空数据后，示例数据将自动移除。
            </Text>
          </View>
        )}

        {/* 数据管理 */}
        <View className="bg-card rounded-lg p-4">
          <Text className="text-lg font-semibold text-foreground mb-3 break-keep">数据管理</Text>

          <View className="space-y-2">
            <View className="flex items-center justify-between py-2">
              <Text className="text-sm text-foreground break-keep">当前记录数</Text>
              <Text className="text-sm font-semibold text-primary break-keep">{recordCount} 条</Text>
            </View>

            <Button
              className="w-full bg-destructive text-white py-3 rounded-lg break-keep text-base"
              size="default"
              onClick={handleClearAll}>
              清空所有记录
            </Button>
            <Text className="text-xs text-muted-foreground break-keep">⚠️ 此操作将永久删除所有记录，无法恢复</Text>
          </View>
        </View>

        {/* 数据导入 */}
        <View className="bg-card rounded-lg p-4">
          <Text className="text-lg font-semibold text-foreground mb-3 break-keep">数据导入</Text>

          <View className="space-y-2">
            <Button
              className="w-full bg-primary text-white py-3 rounded-lg break-keep text-base"
              size="default"
              onClick={handleOpenDirectImport}>
              直接导入（粘贴文本）
            </Button>

            <Text className="text-xs text-muted-foreground break-keep">
              💡 支持粘贴多行文本数据，每行格式：日期时间,余额,充值金额
            </Text>
            <Text className="text-xs text-muted-foreground break-keep">⚠️ CSV 文件导入导出功能因小程序限制暂不可用</Text>
          </View>
        </View>

        {/* 参数设置 */}
        <View className="bg-card rounded-lg p-4">
          <Text className="text-lg font-semibold text-foreground mb-3 break-keep">参数设置</Text>

          <View className="space-y-4">
            {/* 显示范围 */}
            <View>
              <Text className="text-sm text-foreground mb-2 break-keep">显示范围</Text>
              <RadioGroup onChange={(e) => setDisplayRange(e.detail.value)}>
                <View className="space-y-2">
                  <View className="flex items-center gap-2 py-2">
                    <Radio value="all" color="#0080ff" checked={displayRange === 'all'} />
                    <Text className="text-sm text-foreground break-keep">全部</Text>
                  </View>
                  <View className="flex items-center gap-2 py-2">
                    <Radio value="recent7" color="#0080ff" checked={displayRange === 'recent7'} />
                    <Text className="text-sm text-foreground break-keep">近 7 天</Text>
                  </View>
                  <View className="flex items-center gap-2 py-2">
                    <Radio value="recent30" color="#0080ff" checked={displayRange === 'recent30'} />
                    <Text className="text-sm text-foreground break-keep">近 30 天（默认）</Text>
                  </View>
                  <View className="flex items-center gap-2 py-2">
                    <Radio value="currentMonth" color="#0080ff" checked={displayRange === 'currentMonth'} />
                    <Text className="text-sm text-foreground break-keep">本月</Text>
                  </View>
                </View>
              </RadioGroup>
              <Text className="text-xs text-muted-foreground mt-2 break-keep">
                仅影响柱状图显示范围，不影响原始数据和计算结果
              </Text>
            </View>

            {/* 每日费用上限 */}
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

            {/* 历史记录每页显示条数 */}
            <View>
              <Text className="text-sm text-foreground mb-2 break-keep">历史记录每页显示条数</Text>
              <RadioGroup onChange={(e) => setRecordsPerPage(e.detail.value)}>
                <View className="space-y-2">
                  <View className="flex items-center gap-2 py-2">
                    <Radio value="10" color="#0080ff" checked={recordsPerPage === '10'} />
                    <Text className="text-sm text-foreground break-keep">10 条</Text>
                  </View>
                  <View className="flex items-center gap-2 py-2">
                    <Radio value="20" color="#0080ff" checked={recordsPerPage === '20'} />
                    <Text className="text-sm text-foreground break-keep">20 条</Text>
                  </View>
                  <View className="flex items-center gap-2 py-2">
                    <Radio value="30" color="#0080ff" checked={recordsPerPage === '30'} />
                    <Text className="text-sm text-foreground break-keep">30 条</Text>
                  </View>
                </View>
              </RadioGroup>
              <Text className="text-xs text-muted-foreground mt-2 break-keep">
                控制主页历史记录列表每页显示的记录数量
              </Text>
            </View>

            {/* 保存设置按钮 */}
            <Button
              className="w-full bg-primary text-white py-3 rounded-lg break-keep text-base"
              size="default"
              onClick={handleSaveSettings}>
              保存设置
            </Button>

            {/* 重新计算/刷新图表按钮 */}
            <Button
              className="w-full bg-secondary text-foreground py-3 rounded-lg break-keep text-base"
              size="default"
              onClick={handleRefresh}>
              <View className="flex items-center justify-center gap-2">
                <View className="i-mdi-refresh text-lg" />
                <Text className="break-keep">重新计算 / 刷新图表</Text>
              </View>
            </Button>
            <Text className="text-xs text-muted-foreground break-keep">
              重新执行费用计算并刷新柱状图，不修改原始记录数据
            </Text>
          </View>
        </View>
      </View>

      {/* 直接导入对话框 */}
      {showDirectImport && (
        <View
          className="fixed inset-0 bg-black/50 flex items-center justify-center z-50"
          onClick={handleCloseDirectImport}>
          <View
            className="bg-card rounded-xl p-5 mx-4 w-full max-w-md"
            onClick={(e) => e.stopPropagation()}
            style={{maxWidth: '90%'}}>
            <Text className="text-lg font-semibold text-foreground mb-3 break-keep">直接导入数据</Text>

            <Text className="text-xs text-muted-foreground mb-2 break-keep">
              格式：每行一条记录，格式为 日期时间,余额,充值金额
            </Text>
            <Text className="text-xs text-muted-foreground mb-3 break-keep">示例：2025-12-24 19:06,898.13,0</Text>

            <View className="bg-input rounded-lg border border-border p-3 mb-4">
              <Textarea
                className="w-full text-foreground"
                style={{minHeight: '300px', padding: 0, border: 'none', background: 'transparent'}}
                placeholder="粘贴数据，每行一条记录"
                value={directImportText}
                onInput={(e) => setDirectImportText(e.detail.value)}
                autoHeight
                maxlength={-1}
              />
            </View>

            <View className="flex gap-2">
              <Button
                className="flex-1 bg-secondary text-foreground py-3 rounded-lg break-keep text-base"
                size="default"
                onClick={handleCloseDirectImport}>
                取消
              </Button>
              <Button
                className="flex-1 bg-primary text-white py-3 rounded-lg break-keep text-base"
                size="default"
                onClick={handleConfirmDirectImport}>
                导入
              </Button>
            </View>
          </View>
        </View>
      )}
    </View>
  )
}
