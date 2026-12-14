# 搜索与播放队列

## 搜索范围

| 入口 | 匹配和定位方式 |
| --- | --- |
| 在线聚合搜索 | `services/aggregate-ranking.ts` 根据歌名、歌手和版本词排序，支持把歌手放在歌名前面。Live、伴奏等意图参与排名，同分保留原序，保留平台与歌曲 ID。 |
| 本地音乐 | `services/local-track-search.ts` 在本机索引标题、歌手、专辑和文件名。支持空格分词、全拼、首字母、ü / v 和混合输入，如 `zjl qt`。目录名不参与匹配，多音字读法取决于 `pinyin-pro`。 |
| 最近播放 | 歌名、歌手、专辑关键词与时间、来源筛选取交集。筛选变化时清除选择并复位列表。 |
| 播放队列 | `useQueueTools` 按歌名、歌手、专辑计算命中下标，输入后定位第一项，上一项和下一项循环查找。定位只改变浏览位置。 |

## 列表操作

| 操作 | 对当前播放和队列的影响 |
| --- | --- |
| 点播一首 | 在普通歌单、搜索或历史里，只追加所点歌曲并立即播放。已有相同平台和 ID 时直接播放已有条目。 |
| 加入队列 | 追加当前筛选结果，多选时只追加勾选的歌曲。已有播放会话继续播放。 |
| 播放全部 | 用当前操作范围内的歌曲替换队列并开始播放。 |
| 下一首播放 | 将指定歌曲安排在当前项之后。 |

「为你整理」和听歌统计中的歌曲来自存档。单曲通过 `playReportSong` 恢复文件地址，再走 `playSingle` 追加和去重。所选文件不可用时提示失败，原队列保留。合辑中的「全部播放」调用 `playReportSongs`，依次过滤失效文件并从可播放项开始。

## 队列管理

参考 [YesPlayMusic 的统一歌曲菜单](https://github.com/qier222/YesPlayMusic/blob/eeabfe34dc93122c5618d004e820fb6af41b0693/lib/menus.dart)
与 [Metrolist 的队列菜单](https://github.com/MetrolistGroup/Metrolist/blob/646a856d320994c8477b32db72d9cffd51a8ae9b/androidApp/src/main/kotlin/com/metrolist/android/ui/menu/QueueMenu.kt)；
仅借鉴交互和状态组织，没有复制源码、资源或引入依赖。

- 底栏和播放页共用搜索与撤销逻辑。列表按可视窗口渲染，序号列随队列总数位数与字号调整宽度。手机和平板可从行菜单安排下一首、调整顺序或移除，TV 保留直接移动键。
- 单曲移除后 6 秒内可撤销。恢复前检查队列对象、长度、顺序和条目身份，成功后同步原生时间线并保存。再次操作队列后旧撤销失效。
- 「保存队列到歌单」保存打开选择器时的快照。「移除重复歌曲」按平台和 ID 去重，优先保留当前条目。
- 清空先打开管理菜单：“仅保留当前歌曲 / 清空并停止播放”。取消不改变播放。
- `PlayerStore.keepCurrentOnly()` 保留当前对象、进度与播放/暂停态，清除待播锁，退出 FM 补歌会话并保存。
- 共享 `playbackQueueManagement` 以当前对象、播放代次、队列对象/顺序/身份校验回执，过期或重复选择无效。
- 底栏队列手动浏览不被切歌拉回，主动定位恢复跟随；全局操作表的显示层级和遥控器焦点优先于底栏队列。

## 回归检查

运行 `npm run check:mobile-search`、`node tools/check-local-search.mjs`、`node tools/check-playback-queue.mjs` 和 `node tools/check-tv-queue.mjs`。设备复查时可用超过 100 首的队列，放大字号，依次检查 99、100、101 行的对齐、搜索定位、撤销和切歌后的浏览位置。
