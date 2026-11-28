# 队列、历史与播客实用功能

## 听歌识曲独立页（2026-11-27）

首页「网络广播」旁增加「听歌识曲」，手机两项固定同排；宽屏首页快捷入口也提供广播和识曲。新页 `pages/song-recognition/index` 使用 QtPageFrame、QtIcon、QtButton 和共享主题/字号，中央麦克风与淡圆环对应开始与取消，下方显示识别状态、歌名、歌手和专辑。播放页的识曲工具与结果弹层移除，实时字幕保持原入口。

页面由用户点击后才申请麦克风，沿用已有 12 秒采样、指纹与联网识别链；展示授权、聆听、处理、匹配和失败状态。取消、隐藏、退出或销毁清理当前识曲会话和计时器，迟到权限/识别回调作废。命中后的「搜索这首歌」通过一次性内存意图预填并执行歌曲搜索，不再写剪贴板。宽屏工具托管在首页和「我的」两个宿主均已接入。

本次只修改前端页面、导航和相关检查脚本，未改识曲原生插件。按用户要求未运行自动测试、构建、HBuilderX 或模拟器；下文历史验证记录不代表本轮已验收。

日期：2026-11-26。由同一代理独立实现，没有子代理。
完整双端参考和固定源码链接见
[GitHub 功能改进记录](../../qt-pc/docs/github-listening-tools-2026-11-26.md)。

参考 Feishin 的保存为歌单、Audacious 的列表去重、AntennaPod 的收听状态与回听、
Audiobookshelf 的时间书签；只借鉴交互及状态组织，未复制源码或增加依赖。

## 入口与行为

- 底栏/播放页队列管理新增“保存队列到歌单”和“移除重复歌曲”。
  保存打开时的歌曲快照，可新建或选择已有歌单；沿用已有版本冲突选择和账号隔离。
- 去重按来源和 ID，保留正在播放的条目、进度与播放代次。
  同步随机播放顺序时按剩余出现次数限制旧条目，避免界面去重后原生继续重复播放；
  保持原有随机顺序，普通同步仍保留有意加入的重复歌曲。
- 历史页支持歌名/歌手/专辑多词过滤与清除，过滤变更清理选择、复位滚动。
- 播客页支持标题/简介搜索、全部/未听完/继续听/已完成、最新/最早优先。
  筛选后按 24 条分页，保留大订阅的首屏性能。
- 单集可标记听完/未听；标记未听重置续播位置。
  正在播放的单集不允许手工改标记，存储失败保留原标记并显示错误。
- 播客页和播放页字幕工具栏新增“书签与回听”，支持备注、删除、
  按时间跳转、后退 15 秒/前进 30 秒。
- 书签按音频直链在本机分开保存，每集最多 200 条、备注最多 120 字，同秒添加更新备注。
  损坏或不可读的数据不会被空列表覆盖；换集关闭面板，旧控件不能定位到新集。
  投屏不支持 seek 时禁用回听，仍可添加书签。

## 组件与状态

- `qt-list-filter`：通用本地过滤输入，`modelValue` / `update:modelValue` / `placeholder`。
- `qt-queue-save`：业务适配器，`visible` / `update:visible`；
  复用 QtPlaylistPicker，快照与账号代次属于一次打开动作。
- `qt-podcast-bookmarks`：业务适配器，`visible` / `update:visible` / `audioUrl`；
  复用 QtSheet / QtButton，挂在完整页面层。宽屏间距固定 px，输入框
  40px、TV 56px，正文按窗口高度限定并滚动。
- QtUI readme、catalog、design 已同步公开契约。

新增服务：`services/listening-tools.ts`、`services/listening-bookmarks.ts`。
`savePodcastProgress` 返回实际写入是否成功，既有自动进度调用可继续忽略返回值，
手工标记必须检查后再刷新界面。

## 验证

- `npm run check`；新增 `check:listening-tools` 已进入常规链路。
- `npm run check:tv`；播放顺序调整后补跑 `check:tv-queue`，17 组通过。
- 新收听工具 7 组真实组件/服务测试：当前条目和播放意图、保存快照、
  随机顺序同步、历史搜索、书签持久化/同秒更新/跨集隔离、
  375/1000/1920 宽度、TV Back、换集失效、损坏数据保护。
- 播客回归覆盖搜索与状态过滤、排序、手工标记以及存储失败恢复。
- HBuilderX 5.34 Android Vapor bytecode 资源编译；
  输出 `_tmp/listening-android-20261126`，最终日志 `_tmp/listening-android-final.log`。

其他日志：`_tmp/listening-mobile-final.log`、`_tmp/listening-tv-check.log`、
`_tmp/listening-tv-queue-final.log`、`_tmp/listening-tools.log`。

网络、存储及原生 SDK 边界在测试中受控；资源构建不是 APK/自定义基座构建。
未连接真实手机/电视，未声称硬件遥控器、设备绘制或投屏连续播放已经实机验收。
书签目前仅保存在本机，不随账号跨设备同步。未创建 Git commit。

## 播客播放模式与全局进度（2026-11-26 后续）

在现有完整播放页加入播客模式：紧凑和宽屏主操作统一为退 15 秒、播放/暂停、
进 30 秒，工具行固定书签、倍速、定时、文稿，顶部可返回订阅。TV 沿用公共
QtButton 的 56px 下限；投屏不支持定位时禁用跳转，投屏期间禁用本机倍速。
播客不显示搜索歌曲歌词，点击主持人区域打开订阅；横向滑动执行快退/快进。

`services/podcast-progress.ts` 由 App 启动，页面只接收保存成功事件。
每 5 秒尝试写入，位移不足 15 秒时节流；暂停、切集和后台补存，启动零位置
不会覆盖续播，存储失败保留重试机会。已删除订阅不会被播放进度重新创建。
`player.play` 的可选起播位置交给本次原生时间线，关闭订阅页不再丢失续播操作，
也没有迟到的页面定位干扰下一集。

新增 `qt-podcast-transport` 为单集业务适配器，复用 QtButton / useQtLayout /
DLNA 能力。readme、design、component-catalog 已记录用途和共用组件的取舍。

本轮 `npm run check` 全量通过，`check:tv-surfaces` 27 组、
`check:tv-primary --case=podcast` 通过；完整播客页在 375×800、960×600、
1280×720 测试工具、倍速、投屏限制、返回音乐以及直接传给原生的 60 秒续播。
HBuilderX 5.34 Android Vapor bytecode 资源编译完成。
手机/TV 受控运行时测试与资源编译均不能替代真机验收，本轮未安装到设备。

固定的 AntennaPod 参考、双端实现边界及全部日志见
[播客播放与续播优化记录](../../qt-pc/docs/podcast-playback-2026-11-26.md)。
