import type { Song } from "@/types/music";
import { watch } from "vue";
import type { PodcastEpisode } from "@/services/podcast";
import { listPodcastShows, listPodcastEpisodes, savePodcastProgress } from "@/services/podcast";

export const PODCAST_PROGRESS_EVENT = "qt-podcast-progress";

/** App lifetime, independent of the library/player page and its visibility. */
export class PodcastProgressTracker {
  private url = "";
  private episode: PodcastEpisode | null = null;
  private position = 0;
  private duration = 0;
  private heard = false;
  private lastWriteAt = 0;
  private wasPlaying = false;

  sample(song: Song | null, seconds: number, duration: number, playing: boolean): void {
    const url = song != null && song.platform == "podcast" ? song.id : "";
    if (url != this.url) {
      this.flush(true);
      this.url = url;
      this.episode = null;
      this.position = 0;
      this.duration = 0;
      this.heard = false;
      this.wasPlaying = false;
      this.lastWriteAt = 0;
      if (url.length > 0) {
        const shows = listPodcastShows();
        const album = song != null ? song.album : "";
        const ordered = shows.filter((show): boolean => show.title == album).concat(shows.filter((show): boolean => show.title != album));
        for (let i = 0; i < ordered.length; i++) {
          const hit = listPodcastEpisodes(ordered[i].id).find((ep: PodcastEpisode): boolean => ep.audioUrl == url);
          if (hit != null) { this.episode = hit; break; }
        }
      }
    }
    if (url.length == 0 || !Number.isFinite(seconds) || !Number.isFinite(duration)) return;
    if (seconds > 0) this.heard = true;
    this.position = Math.max(0, Math.round(seconds * 1000));
    this.duration = Math.max(0, Math.round(duration * 1000));
    const paused = this.wasPlaying && !playing;
    this.wasPlaying = playing;
    if (paused || Date.now() - this.lastWriteAt >= 5000) this.flush(paused);
  }

  flush(force: boolean = true): void {
    const ep = this.episode;
    if (ep == null || !this.heard) return;
    const total = this.duration > 0 ? this.duration : ep.durationMs;
    const played = ep.played || (total > 0 && this.position >= total * 0.95);
    if (this.position == ep.positionMs && played == ep.played) return;
    if (!force && played == ep.played && Math.abs(this.position - ep.positionMs) < 15000) return;
    // A removed subscription must never be recreated by a retained session.
    if (!listPodcastShows().some((show): boolean => show.id == ep.showId)) return;
    if (!savePodcastProgress(ep.showId, ep.id, this.position, played)) return;
    ep.positionMs = this.position;
    ep.played = played;
    this.lastWriteAt = Date.now();
    uni.$emit(PODCAST_PROGRESS_EVENT, { ...ep });
  }
}

export const podcastProgress = new PodcastProgressTracker();

/** App calls once after restore. Watch batches each identity + timeline update. */
export function startPodcastProgress(player: { current: Song | null; progress: number; duration: number; playing: boolean }): () => void {
  const off = watch(() => [player.current, player.progress, player.duration, player.playing], () => {
    podcastProgress.sample(player.current, player.progress, player.duration, player.playing);
  }, { immediate: true });
  return (): void => { podcastProgress.flush(true); off(); };
}
