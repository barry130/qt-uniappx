# 搜索与队列体验续改

本轮移动端改动集中在播放队列，由同一代理独立完成，没有子代理。
完整双端参考、选择依据与验证记录见 [桌面仓库记录](../../qt-pc/docs/github-search-queue-2026-11-25.md)。

参考 [YesPlayMusic 的统一歌曲菜单](https://github.com/qier222/YesPlayMusic/blob/eeabfe34dc93122c5618d004e820fb6af41b0693/lib/menus.dart)
与 [Metrolist 的队列菜单](https://github.com/MetrolistGroup/Metrolist/blob/646a856d320994c8477b32db72d9cffd51a8ae9b/androidApp/src/main/kotlin/com/metrolist/android/ui/menu/QueueMenu.kt)；
仅借鉴交互和状态组织，没有复制源码、资源或引入依赖。

- 底栏队列和播放页队列的手机/平板布局均显示更多入口，可安排下一首、调整顺序或移除。TV 保留直接移动键。
- 清空先打开管理菜单：“仅保留当前歌曲 / 清空并停止播放”。取消不改变播放。
- `PlayerStore.keepCurrentOnly()` 保留当前对象、进度与播放/暂停态，清除待播锁，退出 FM 补歌会话并保存。
- 共享 `playbackQueueManagement` 以当前对象、播放代次、队列对象/顺序/身份校验回执，过期或重复选择无效。
- 底栏队列手动浏览不被切歌拉回，主动定位恢复跟随；全局操作表的显示层级和遥控器焦点优先于底栏队列。

验证：完整 `npm run check`、额外队列 17 组、播放页面 26 组、HBuilderX 5.34 Android Vapor bytecode 资源编译通过。
产物 `_tmp/search-queue-android-20261125`。375/1280 宽度下真实模板与播放器服务使用受控原生边界验证；
未打安装包、未完成真机/模拟器绘制与音频验收。
