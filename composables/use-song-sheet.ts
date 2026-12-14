/**
 * 统一的歌曲更多菜单（qt-action-sheet）逻辑
 * 供每日推荐 / 歌单详情 / 排行榜详情 / 搜索 / 歌手等页面复用，
 * 避免每个页面重复维护 sheet 状态与动作处理。
 */
import { ref, computed } from "vue";
import type { Song } from "@/types/music";
import { usePlayerStore } from "@/stores/player";
import { useShareCardStore } from "@/stores/share-card";
import { useDownloadsStore } from "@/stores/downloads";
import { useDislikesStore } from "@/stores/dislikes";
import { useThemeStore } from "@/uni_modules/qt-ui/stores/theme";
import type { SheetAction } from "@/uni_modules/qt-ui/components/qt-action-sheet/qt-action-sheet.uvue";
import { qtShowToast } from "@/services/toast";
import {
  getSongStyle,
  hasRecognizedStyle,
  isSongEligibleForStyle,
  isSongStyleEnabled,
  isSongStyleAnalyzing,
  isSongStyleOfflineSupported,
  analyzeSongStyleOffline,
  formatSongStyleBadge,
  songStyleEnabled,
  songStyleTick,
} from "@/services/song-style";
import { styleModelReadyForAnalysis, ensureStyleModelAtStartup } from "@/services/style-model";

export function useSongSheet() {
  const player = usePlayerStore();
  const shareCard = useShareCardStore();
  const downloads = useDownloadsStore();
  const dislikes = useDislikesStore();
  const theme = useThemeStore();

  const sheetSong = ref<Song | null>(null);
  const sheetVisible = ref(false);

  const sheetEntries = computed((): { ids: string[]; actions: SheetAction[] } => {
    const _tick = songStyleTick.value;
    const _styleEnabled = songStyleEnabled.value;
    const song = sheetSong.value;
    if (song == null) return { ids: [], actions: [] };
    const liked = player.isLiked(song);
    const downloaded = downloads.has(song);
    // 屏蔽按钮显隐：歌曲按钮看 hasSongRule（不含歌手规则——歌手规则命中的歌，
    // 取歌按钮必须独立于歌手按钮可单独解除）；歌手按钮只在串非空时给
    const songBanned = dislikes.hasSongRule(song);
    const hasSinger = song.singer != null && song.singer.length > 0;
    const singerBanned = hasSinger && dislikes.hasSingerRule(song.singer);
    const ids: string[] = [
      "play-next",
      "like",
      "add-queue",
      "download",
      "share",
      "artist",
    ];
    const actions: SheetAction[] = [
      { name: "下一首播放" },
      { name: liked ? "取消收藏" : "加入歌单", color: liked ? theme.skin.danger : undefined },
      { name: "加入播放队列" },
      {
        name: downloaded ? "已在下载列表" : "下载到本地",
        disabled: downloaded,
      },
      { name: "分享" },
      { name: "查看歌手" },
    ];
    if (_styleEnabled && isSongStyleEnabled() && isSongEligibleForStyle(song) && isSongStyleOfflineSupported()) {
      const analyzing = isSongStyleAnalyzing(song);
      const styleRec = _tick >= 0 ? getSongStyle(song) : null;
      let label = "识别曲风";
      if (analyzing) label = "曲风识别中…";
      else if (styleRec != null && hasRecognizedStyle(styleRec)) {
        label = "重新识别曲风（" + formatSongStyleBadge(styleRec) + "）";
      } else if (styleRec != null) {
        label = "重新识别曲风";
      }
      ids.push("style-analyze");
      actions.push({ name: label, disabled: analyzing });
    }
    ids.push("ban-song");
    actions.push({
      name: songBanned ? "取消屏蔽这首歌" : "屏蔽这首歌",
      color: songBanned ? theme.skin.accent : undefined,
    });
    if (hasSinger) {
      ids.push("ban-singer");
      actions.push({
        name: singerBanned ? "取消屏蔽该歌手" : "屏蔽该歌手",
        color: singerBanned ? theme.skin.accent : undefined,
      });
    }
    return { ids, actions };
  });

  const sheetActions = computed<SheetAction[]>(() => sheetEntries.value.actions);

  function openSheet(song: Song): void {
    sheetSong.value = song;
    sheetVisible.value = true;
  }

  function triggerOfflineStyle(song: Song): void {
    if (!isSongStyleEnabled()) return;
    if (isSongStyleAnalyzing(song)) {
      qtShowToast({ title: "正在识别这首歌的曲风，请稍候", icon: "none" });
      return;
    }
    if (!styleModelReadyForAnalysis()) {
      ensureStyleModelAtStartup();
      qtShowToast({ title: "曲风模型正在后台下载，完成后可识别", icon: "none" });
      return;
    }
    qtShowToast({ title: "正在后台识别整首曲风…", icon: "none" });
    analyzeSongStyleOffline(song, { force: true, allowDownload: true }).then((result) => {
      if (result.ok && result.record != null) {
        const title = hasRecognizedStyle(result.record)
          ? "曲风识别完成：" + formatSongStyleBadge(result.record)
          : "整曲分析完成，曲风特征不明显";
        qtShowToast({ title, icon: "none" });
      } else if (result.reason != "cancelled" && result.reason != "preempted") {
        let msg = "曲风识别失败，请稍后重试";
        if (result.reason == "model-not-ready") {
          ensureStyleModelAtStartup();
          msg = "曲风模型正在后台下载，完成后可识别";
        } else if (result.reason == "source-unavailable") {
          msg = "无法获取歌曲音频，暂无法识别";
        } else if (result.reason == "silent-audio") {
          msg = "音频能量过低，暂无法识别";
        }
        qtShowToast({ title: msg, icon: "none" });
      }
    });
  }

  function onSheetSelect(_action: SheetAction, index: number): void {
    const song = sheetSong.value;
    if (song == null) return;
    const ids = sheetEntries.value.ids;
    if (index < 0 || index >= ids.length) return;
    const actionId = ids[index];
    if (actionId == "play-next") {
      player.playNext(song);
    } else if (actionId == "like") {
      player.showPlaylistPickerFor(song);
    } else if (actionId == "add-queue") {
      player.addToQueue(song);
    } else if (actionId == "download") {
      if (!downloads.has(song)) {
        downloads.download(song);
      }
    } else if (actionId == "share") {
      shareCard.open(song);
    } else if (actionId == "artist") {
      uni.navigateTo({
        url:
          "/pages/artist/index?name=" +
          encodeURIComponent(song.singer) +
          "&platform=" +
          song.platform,
      });
    } else if (actionId == "style-analyze") {
      triggerOfflineStyle(song);
    } else if (actionId == "ban-song") {
      const songBanned = dislikes.hasSongRule(song);
      if (songBanned) {
        dislikes.unbanSong(song);
        qtShowToast({ title: "已取消屏蔽", icon: "none" });
      } else if (dislikes.banSong(song)) {
        qtShowToast({ title: "已屏蔽，不再自动播放", icon: "none" });
      } else {
        qtShowToast({ title: "这首歌无法按歌名屏蔽", icon: "none" });
      }
    } else if (actionId == "ban-singer") {
      const singer = song.singer != null ? song.singer : "";
      if (singer.length == 0) return;
      if (dislikes.hasSingerRule(singer)) {
        dislikes.unbanSinger(singer);
        qtShowToast({ title: "已取消屏蔽该歌手", icon: "none" });
      } else {
        dislikes.banSinger(singer);
        qtShowToast({ title: "已屏蔽该歌手", icon: "none" });
      }
    }
  }

  function sheetTitle(): string {
    const song = sheetSong.value;
    if (song == null) return "";
    return song.name + " - " + song.singer;
  }

  return { sheetVisible, sheetActions, openSheet, onSheetSelect, sheetTitle };
}
