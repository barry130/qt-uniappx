package uts.sdk.modules.qtAudioPlayer

import android.net.Uri
import androidx.media3.common.C
import androidx.media3.common.ForwardingSimpleBasePlayer
import androidx.media3.common.MediaItem
import androidx.media3.common.Metadata
import androidx.media3.common.Player
import androidx.media3.common.SimpleBasePlayer
import androidx.media3.common.Tracks
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.HttpDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.upstream.DefaultLoadErrorHandlingPolicy
import androidx.media3.exoplayer.upstream.LoadErrorHandlingPolicy
import androidx.media3.extractor.DefaultExtractorsFactory
import androidx.media3.extractor.metadata.id3.TextInformationFrame
import androidx.media3.extractor.metadata.vorbis.VorbisComment
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import java.util.HashMap

/** Manual media keys always move a track. Repeat-one governs automatic transitions only. */
class QtLocalSessionPlayer(private val local: Player) : ForwardingSimpleBasePlayer(local) {
    override fun getState(): SimpleBasePlayer.State {
        val state = super.getState()
        // Media3 treats repeat-one as off for navigation and hides the end buttons.
        if (state.repeatMode != Player.REPEAT_MODE_ONE || state.timeline.windowCount < 2) return state
        val commands = state.availableCommands.buildUpon()
            .add(Player.COMMAND_SEEK_TO_PREVIOUS)
            .add(Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM)
            .add(Player.COMMAND_SEEK_TO_NEXT)
            .add(Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM)
            .build()
        return state.buildUpon().setAvailableCommands(commands).build()
    }

    override fun handleSeek(mediaItemIndex: Int, positionMs: Long, seekCommand: Int): ListenableFuture<*> {
        val step = when (seekCommand) {
            Player.COMMAND_SEEK_TO_PREVIOUS, Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM -> -1
            Player.COMMAND_SEEK_TO_NEXT, Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM -> 1
            else -> return super.handleSeek(mediaItemIndex, positionMs, seekCommand)
        }
        val count = local.mediaItemCount
        val target = local.currentMediaItemIndex + step
        if (count < 2 || local.isPlayingAd ||
            (local.repeatMode == Player.REPEAT_MODE_OFF && target !in 0 until count)
        ) {
            return super.handleSeek(mediaItemIndex, positionMs, seekCommand)
        }
        // seekToPrevious() normally restarts this song once a few seconds have elapsed.
        local.seekTo((target + count) % count, 0L)
        // After a load error seekTo only moves the cursor. Honour the existing play intent.
        if (local.playWhenReady && local.playbackState == Player.STATE_IDLE) local.prepare()
        return Futures.immediateVoidFuture()
    }
}

/**
 * Custom load error policy for music streaming:
 * - Fail fast (C.TIME_UNSET) on expired/forbidden/missing signed URLs (HTTP 401/403/404/410/416)
 *   and on qt-resolve failures that already exhausted JS fallback budgets, letting JS refetch a
 *   fresh signed link immediately instead of Media3 retrying the dead link 3 times.
 * - Retain Media3's exponential backoff for transient socket/network blips.
 */
class QtLoadErrorHandlingPolicy : DefaultLoadErrorHandlingPolicy() {
    override fun getRetryDelayMsFor(loadErrorInfo: LoadErrorHandlingPolicy.LoadErrorInfo): Long {
        var cur: Throwable? = loadErrorInfo.exception
        var depth = 0
        while (cur != null && depth < 10) {
            if (cur is HttpDataSource.InvalidResponseCodeException) {
                val code = cur.responseCode
                if (code == 401 || code == 403 || code == 404 || code == 410 || code == 416) {
                    return C.TIME_UNSET
                }
            }
            val msg = cur.message
            if (msg != null && (
                msg.contains("解析播放地址失败") ||
                msg.contains("解析已取消") ||
                msg.contains("音乐源设置已变化")
            )) {
                return C.TIME_UNSET
            }
            cur = cur.cause
            depth++
        }
        return super.getRetryDelayMsFor(loadErrorInfo)
    }
}

object QtPlaybackPolicy {

    @JvmStatic
    fun buildMediaSourceFactory(dataSourceFactory: DataSource.Factory): DefaultMediaSourceFactory {
        val extractors = DefaultExtractorsFactory()
            .setConstantBitrateSeekingEnabled(true)
        return DefaultMediaSourceFactory(dataSourceFactory, extractors)
            .setLoadErrorHandlingPolicy(QtLoadErrorHandlingPolicy())
    }

    @JvmStatic
    fun buildLoadControl(): DefaultLoadControl {
        return DefaultLoadControl.Builder()
            .setBufferDurationsMs(15000, 50000, 1000, 2000)
            .setBackBuffer(30000, true)
            .setPrioritizeTimeOverSizeThresholds(true)
            .build()
    }

    @JvmStatic
    fun buildLiveLoadControl(): DefaultLoadControl {
        return DefaultLoadControl.Builder()
            .setBufferDurationsMs(6000, 20000, 1000, 2000)
            .setBackBuffer(0, false)
            .setPrioritizeTimeOverSizeThresholds(true)
            .build()
    }

    @JvmStatic
    fun buildLiveMediaItem(url: String): MediaItem {
        val builder = MediaItem.Builder().setUri(url)
        if (url.lowercase().contains(".m3u8")) {
            builder.setMimeType("application/x-mpegURL")
            builder.setLiveConfiguration(
                MediaItem.LiveConfiguration.Builder()
                    .setTargetOffsetMs(4000L)
                    .setMinOffsetMs(2000L)
                    .setMaxOffsetMs(12000L)
                    .setMinPlaybackSpeed(0.97f)
                    .setMaxPlaybackSpeed(1.03f)
                    .build()
            )
        }
        return builder.build()
    }

    @JvmStatic
    fun applyResolvedUrl(dataSpec: DataSpec, url: String, referer: String?): DataSpec {
        val builder = dataSpec.buildUpon().setUri(Uri.parse(url))
        val trimmed = referer?.trim()
        if (!trimmed.isNullOrEmpty() && (url.startsWith("http://", true) || url.startsWith("https://", true))) {
            val headers = HashMap<String, String>(dataSpec.httpRequestHeaders)
            headers["Referer"] = trimmed
            builder.setHttpRequestHeaders(headers)
        }
        return builder.build()
    }

    @JvmStatic
    fun extractReplayGainDb(metadata: Metadata?): Double {
        if (metadata == null) return Double.NaN
        var trackDb = Double.NaN
        var r128TrackDb = Double.NaN
        var albumDb = Double.NaN
        var r128AlbumDb = Double.NaN
        for (i in 0 until metadata.length()) {
            val entry = metadata.get(i)
            when (entry) {
                is TextInformationFrame -> {
                    if (entry.id.equals("TXXX", ignoreCase = true)) {
                        val desc = entry.description ?: ""
                        val raw = if (entry.values.isNotEmpty()) entry.values[0] else null
                        when {
                            desc.equals("replaygain_track_gain", ignoreCase = true) -> {
                                val parsed = parseDbValue(raw)
                                if (parsed.isFinite()) trackDb = parsed
                            }
                            desc.equals("r128_track_gain", ignoreCase = true) -> {
                                val parsed = parseR128GainDb(raw)
                                if (parsed.isFinite()) r128TrackDb = parsed
                            }
                            desc.equals("replaygain_album_gain", ignoreCase = true) -> {
                                val parsed = parseDbValue(raw)
                                if (parsed.isFinite()) albumDb = parsed
                            }
                            desc.equals("r128_album_gain", ignoreCase = true) -> {
                                val parsed = parseR128GainDb(raw)
                                if (parsed.isFinite()) r128AlbumDb = parsed
                            }
                        }
                    }
                }
                is VorbisComment -> {
                    val key = entry.key
                    when {
                        key.equals("REPLAYGAIN_TRACK_GAIN", ignoreCase = true) -> {
                            val parsed = parseDbValue(entry.value)
                            if (parsed.isFinite()) trackDb = parsed
                        }
                        key.equals("R128_TRACK_GAIN", ignoreCase = true) -> {
                            val parsed = parseR128GainDb(entry.value)
                            if (parsed.isFinite()) r128TrackDb = parsed
                        }
                        key.equals("REPLAYGAIN_ALBUM_GAIN", ignoreCase = true) -> {
                            val parsed = parseDbValue(entry.value)
                            if (parsed.isFinite()) albumDb = parsed
                        }
                        key.equals("R128_ALBUM_GAIN", ignoreCase = true) -> {
                            val parsed = parseR128GainDb(entry.value)
                            if (parsed.isFinite()) r128AlbumDb = parsed
                        }
                    }
                }
            }
        }
        if (trackDb.isFinite()) return trackDb
        if (r128TrackDb.isFinite()) return r128TrackDb
        if (albumDb.isFinite()) return albumDb
        if (r128AlbumDb.isFinite()) return r128AlbumDb
        return Double.NaN
    }

    @JvmStatic
    fun extractReplayGainFromTracks(tracks: Tracks?): Double {
        if (tracks == null) return Double.NaN
        val groups = tracks.groups
        for (g in 0 until groups.size) {
            val group = groups[g]
            if (!group.isSelected) continue
            for (t in 0 until group.length) {
                if (!group.isTrackSelected(t)) continue
                val parsed = extractReplayGainDb(group.getTrackFormat(t).metadata)
                if (parsed.isFinite()) return parsed
            }
        }
        return Double.NaN
    }

    @JvmStatic
    fun describeActiveAudioTrack(tracks: Tracks?): String {
        if (tracks == null) return ""
        val groups = tracks.groups
        for (g in 0 until groups.size) {
            val group = groups[g]
            if (group.type != C.TRACK_TYPE_AUDIO || !group.isSelected) continue
            for (t in 0 until group.length) {
                if (!group.isTrackSelected(t)) continue
                val fmt = group.getTrackFormat(t)
                val mime = fmt.sampleMimeType ?: "audio/unknown"
                val sr = if (fmt.sampleRate > 0) "${fmt.sampleRate}Hz" else "?Hz"
                val ch = if (fmt.channelCount > 0) "${fmt.channelCount}ch" else "?ch"
                val pcm = when (fmt.pcmEncoding) {
                    C.ENCODING_PCM_16BIT -> "16bit"
                    C.ENCODING_PCM_24BIT -> "24bit"
                    C.ENCODING_PCM_32BIT -> "32bit"
                    C.ENCODING_PCM_FLOAT -> "float32"
                    else -> ""
                }
                val br = if (fmt.bitrate > 0) "${fmt.bitrate / 1000}kbps" else ""
                val parts = ArrayList<String>(5)
                parts.add(mime)
                parts.add(sr)
                parts.add(ch)
                if (pcm.isNotEmpty()) parts.add("pcm=$pcm")
                if (br.isNotEmpty()) parts.add(br)
                return parts.joinToString(" ")
            }
        }
        return ""
    }

    internal fun parseDbValue(raw: String?): Double {
        if (raw.isNullOrBlank()) return Double.NaN
        val cleaned = raw.trim().replace(Regex("(?i)\\s*db$"), "").trim()
        val value = cleaned.toDoubleOrNull() ?: return Double.NaN
        if (!value.isFinite()) return Double.NaN
        return value.coerceIn(-18.0, 12.0)
    }

    /**
     * Opus / OGG EBU R128 Q7.8 integer gain (referenced to -23 LUFS).
     * ReplayGain 2.0 targets -18 LUFS, so +5.0 dB aligns Opus loudness with ReplayGain tracks.
     */
    internal fun parseR128GainDb(raw: String?): Double {
        if (raw.isNullOrBlank()) return Double.NaN
        val q78 = raw.trim().toIntOrNull() ?: return Double.NaN
        val db = (q78.toDouble() / 256.0) + 5.0
        return db.coerceIn(-18.0, 12.0)
    }
}
