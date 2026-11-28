# 睡眠定时改进记录

日期：2026-11-26。由同一代理独立实现，没有子代理。

## GitHub 参考

参考 Metrolist 固定版本 `299737f2247c9fd96a5b3f995c7c7544a27351cf`：

- [SleepTimerDialog.kt](https://github.com/MetrolistGroup/Metrolist/blob/299737f2247c9fd96a5b3f995c7c7544a27351cf/shared/src/commonMain/kotlin/com/metrolist/shared/ui/components/SleepTimerDialog.kt)：
  自定义时长、当前曲结束、取消集中在同一面板。
- [SleepTimerController.kt](https://github.com/MetrolistGroup/Metrolist/blob/299737f2247c9fd96a5b3f995c7c7544a27351cf/shared/src/commonMain/kotlin/com/metrolist/shared/playback/SleepTimerController.kt)：
  播放层持有状态，展示时钟与到期动作分开。
- [SleepTimerDeadline.kt](https://github.com/MetrolistGroup/Metrolist/blob/299737f2247c9fd96a5b3f995c7c7544a27351cf/desktopApp/src/jvmMain/kotlin/com/metrolist/desktop/state/playback/SleepTimerDeadline.kt)：
  根据截止时间恢复剩余时间。

只借鉴交互与状态组织，没有复制源码、资源或加入依赖。未实现音量渐弱或
“到点后再等待当前曲结束”的组合模式。

## 用户可见变化

- 播放页工具栏、播放设置的“定时关闭”共用 `qt-sleep-timer` 面板。
- 快捷档位为 10/15/20/30/45/60/90/120 分钟；90 现在表示真正的 90 分钟。
- 输入 1–720 整数分钟，按“开始计时”才生效；±5 分钟按钮方便遥控器调整。
- 显示“剩余 分:秒”，隐藏或重新打开后按实际截止时间更新。
- 活跃倒计时可以“再加 10 分钟”；取消、过期或当前曲模式不接受延时。
- 到点可选“停止播放，保留应用”或“停止播放并退出应用”；默认保持既有退出行为。
- 停止保留当前歌曲、队列与进度；之后主动恢复播放也会恢复进度时钟。

## 状态与播放边界

- `QT_SLEEP_AFTER_CURRENT = -1`，0 取消，所有正整数均为分钟。旧 90 哨兵是运行时状态，
  不在持久化数据里，无存档迁移。定时与结束动作仅在本次进程有效。
- 输入/API 校验先于旧定时清理，非法请求保留已设置的定时。
- `sleepRevision` 防止已取消、已延长的旧 timeout 执行；延时基于真实截止时间，
  不用取整的剩余分钟，并取消预设高亮，避免误表示某个原始档位。
- 当前曲模式在自然结束时消费，手动切歌保持定时；自然单曲循环在同曲提前返回前处理，
  不再漏停。停止前不写入下一首的历史/当前曲，重复 ended 回执不再推进队列。
- 停止复用 `stopForExit`，推进播放代次、清理恢复定时器并记录停止意图。
  弱网重试、恢复探测成功/失败、迟到的本地替身失败都检查播放代次；
  迟到的播放错误不能重新启动已经停止的播放。新的主动播放可正常恢复重试。
- `useSleepTimerDisplay` 仅持有前台/可见时的展示 interval；hide/unload/unmount 清理。
  关闭页面不取消 PlayerStore 的实际定时。
- UI 复用 QtSheet、QtOption、QtButton，遵循共享布局/字号和 TV sheet 高度预算，
  有界滚动、选中定位。组件契约已同步到 QtUI readme、catalog、design。

关键文件：`services/player-setting-options.ts`、`stores/player.ts`、
`uni_modules/qt-ui/components/qt-sleep-timer/qt-sleep-timer.uvue`、
`uni_modules/qt-ui/composables/use-sleep-timer-display.ts`。

## 验证

- `tools/check-sleep-timer.mjs`：8 组真实页面/组件/播放器回归，
  包括紧凑/宽屏/TV、90 分钟、自定义校验、延时精度、取消旧 timeout、
  停止保留进度、隐藏/卸载回收、自然结束/单曲循环/手动切歌、
  弱网恢复与迟到结果。网络与原生 SDK 使用受控边界。
- `npm run check`：最终完整移动端检查通过，8 组睡眠用例已加入 `check:playback-intents`。
- `npm run check:tv`：完整遥控器/设置/队列/弹层/媒体页面回归通过。
- HBuilderX 5.34 Android Vapor bytecode 最终资源编译成功；输出目录
  `_tmp/sleep-android-20261126`。
- 两端 `git diff --check` 通过。

日志：`_tmp/sleep-mobile-check-20261126.log`、`_tmp/sleep-mobile-tests-20261126.log`、
`_tmp/sleep-tv-check-20261126.log`、`_tmp/sleep-android-build-20261126.log`。

资源编译不是 APK/自定义基座构建。本轮未修改原生插件、未连接真机/电视，
未完成屏幕关闭、系统挂起及真实遥控器绘制验收。移动定时仍依赖应用运行时调度，
不能据此保证系统挂起或杀进程后的准点执行；定时也不会跨进程重启自动恢复。
未提交 Git commit，工作区原有改动保留。
