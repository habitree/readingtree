/**
 * 음악 재생 엔진 — 단일 <audio> 엘리먼트 (2026-12-12, 모바일 연속재생)
 *
 * 모바일 제약에 맞춘 원칙:
 * 1. 엘리먼트는 하나만 쓴다. iOS 는 재생 허용(사용자 탭)을 **엘리먼트별로** 주므로, 탭으로
 *    허용된 엘리먼트의 src 만 바꿔야 다음 곡의 play() 가 거부되지 않는다.
 * 2. 곡이 끝나면 `ended` 핸들러 안에서 **동기적으로** src 교체 + play() 한다. 화면이 잠긴
 *    상태에서 소리가 끊기면 페이지가 곧 중단되므로 canplay·타이머를 기다리면 이어지지 않는다.
 * 3. 다음 곡은 미리 Blob 으로 받아 전환 순간에 네트워크가 필요 없게 한다.
 * 4. 곡이 하나인 채널(백색소음)은 네이티브 loop — 전환 자체가 없다.
 * 5. 복구는 진행 감시(tick) 하나가 전담한다. 외부 정지(통화·이어폰 분리)는 되살리지 않는다.
 */

import { useMusicPlayer } from "@/hooks/use-music-player";
import type { MusicGenre } from "@/types/music";

const PREFETCH_LEAD_S = 60; // 곡 끝 N초 전부터 다음 곡 선다운로드
const PREFETCH_FORCE_S = 20; // 현재 곡 버퍼링이 덜 끝났어도 이때부터는 시작
const TICK_MS = 2000;
const STALL_TICKS = 5; // 진행 없이 10초면 멈춘 것으로 본다(재시도마다 2배, 최대 4배)
const MAX_ERROR_RETRIES = 3;

export interface MusicEngine {
  startGenre: (genre: MusicGenre) => void;
  resume: () => void;
  pauseAudio: () => void;
  next: () => void;
  /** 재생 종료 — 소스 해제 */
  release: () => void;
  destroy: () => void;
}

export function createMusicEngine(audio: HTMLAudioElement): MusicEngine {
  const store = useMusicPlayer;

  /** 선다운로드 중이거나 완료된 다음 곡 */
  let prefetch: { url: string; abort: AbortController; blobUrl?: string } | null = null;
  /** 현재 src 로 쓰는 Blob URL (곡이 바뀌면 해제) */
  let playingBlobUrl: string | null = null;
  /** 재로드 후 되돌아갈 위치(초) — loadedmetadata 에서 한 번만 소비 */
  let pendingSeek = 0;
  let lastTime = 0;
  let idleTicks = 0;
  let retries = 0;

  const currentTrack = () => {
    const s = store.getState();
    return s.currentGenre?.tracks[s.currentTrack()];
  };

  function play() {
    audio.play().catch((err: unknown) => {
      // AbortError(곡 교체로 취소)·일시 오류는 tick 이 되살린다.
      if (!(err instanceof Error) || err.name !== "NotAllowedError") return;
      // 화면이 꺼진 동안의 거부는 복귀 시 다시 시도한다.
      if (document.visibilityState === "visible") store.getState().pause();
    });
  }

  function dropPrefetch() {
    if (!prefetch) return;
    prefetch.abort.abort();
    if (prefetch.blobUrl) URL.revokeObjectURL(prefetch.blobUrl);
    prefetch = null;
  }

  function setSource(src: string, blobUrl: string | null, seekTo: number) {
    const oldBlobUrl = playingBlobUrl;
    playingBlobUrl = blobUrl;
    pendingSeek = seekTo;
    lastTime = seekTo;
    idleTicks = 0;
    audio.src = src;
    if (oldBlobUrl) URL.revokeObjectURL(oldBlobUrl);
  }

  /** 큐가 가리키는 현재 곡을 로드하고, 재생 상태면 같은 호출 스택에서 바로 재생한다. */
  function loadCurrent() {
    const track = currentTrack();
    if (!track) return;
    let blobUrl: string | null = null;
    if (prefetch?.url === track.url && prefetch.blobUrl) {
      blobUrl = prefetch.blobUrl;
      prefetch = null;
    } else {
      dropPrefetch();
    }
    const state = store.getState();
    retries = 0;
    audio.loop = state.currentGenre?.tracks.length === 1;
    audio.volume = state.volume;
    setSource(blobUrl ?? track.url, blobUrl, 0);
    state.updateTime(0, track.duration);
    if (state.isPlaying) play();
  }

  /** 같은 곡을 원래 URL 로 다시 받아 듣던 위치에서 잇는다. */
  function reload() {
    const track = currentTrack();
    if (!track) return;
    setSource(track.url, null, pendingSeek || audio.currentTime || lastTime);
    play();
  }

  function next() {
    if (store.getState().advance() >= 0) loadCurrent();
  }

  function prefetchNext() {
    const state = store.getState();
    const url = state.currentGenre?.tracks[state.peekNext()]?.url;
    if (!url || prefetch?.url === url) return;
    dropPrefetch();
    const entry: NonNullable<typeof prefetch> = { url, abort: new AbortController() };
    prefetch = entry;
    fetch(url, { signal: entry.abort.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`music prefetch ${res.status}`);
        return res.blob();
      })
      .then((blob) => {
        if (prefetch === entry) entry.blobUrl = URL.createObjectURL(blob);
      })
      .catch(() => {
        // 선다운로드는 최적화일 뿐 — 실패하면 전환 시 원래 URL 로 재생한다.
      });
  }

  function syncPosition() {
    if (!("mediaSession" in navigator) || !navigator.mediaSession.setPositionState) return;
    const { duration, currentTime } = audio;
    if (!Number.isFinite(duration) || duration <= 0) return;
    navigator.mediaSession.setPositionState({
      duration,
      position: Math.min(currentTime, duration),
      playbackRate: 1,
    });
  }

  function onTimeUpdate() {
    const state = store.getState();
    if (!state.currentGenre || pendingSeek) return;
    // 초가 바뀔 때만 스토어 갱신 — 구독 컴포넌트의 불필요한 리렌더 방지
    if (Math.floor(audio.currentTime) !== Math.floor(state.currentTime)) {
      state.updateTime(audio.currentTime);
    }
    if (audio.loop) return;
    const remaining = audio.duration - audio.currentTime;
    if (!(remaining < PREFETCH_LEAD_S)) return;
    const { buffered } = audio;
    const fullyBuffered =
      buffered.length > 0 && buffered.end(buffered.length - 1) >= audio.duration - 1;
    if (fullyBuffered || remaining < PREFETCH_FORCE_S) prefetchNext();
  }

  function onEnded() {
    store.getState().play();
    next();
  }

  function onLoadedMetadata() {
    if (pendingSeek) {
      audio.currentTime = pendingSeek;
      pendingSeek = 0;
    }
    syncPosition();
  }

  /** 브라우저/OS 가 멈춘 경우(통화·이어폰 분리·다른 앱) UI 를 실제 상태에 맞춘다. */
  function onPause() {
    if (!audio.paused || audio.ended || audio.error) return;
    if (store.getState().isPlaying) store.getState().pause();
  }

  function onPlay() {
    const state = store.getState();
    if (state.currentGenre && !state.isPlaying && !audio.paused) state.play();
    syncPosition();
  }

  function onError() {
    // 선다운로드본이 문제면 즉시 원래 URL 로. 그 외(네트워크 등)는 tick 이 간격을 두고 재시도.
    if (playingBlobUrl && store.getState().isPlaying) reload();
  }

  /** 재생 중이어야 하는데 진행이 없으면 되살린다. */
  function tick() {
    const state = store.getState();
    if (!state.isPlaying || !state.currentGenre) return;
    if (audio.ended) {
      next(); // 화면 잠금 등으로 ended 이벤트를 놓친 경우
      return;
    }
    if (audio.currentTime !== lastTime && !audio.paused) {
      lastTime = audio.currentTime;
      idleTicks = 0;
      retries = 0;
      return;
    }
    if (!navigator.onLine && !playingBlobUrl) return; // 연결되면 online 이벤트가 깨운다
    idleTicks += 1;
    if (audio.error) {
      if (retries >= MAX_ERROR_RETRIES) {
        retries = 0;
        state.pause();
        return;
      }
      if (idleTicks < 2 ** retries) return;
    } else {
      if (audio.paused) play();
      if (idleTicks < STALL_TICKS * 2 ** Math.min(retries, 2)) return;
    }
    retries += 1;
    reload();
  }

  /** 화면 복귀·네트워크 복구 시 즉시 재개. 버퍼링 중이면 브라우저에 맡긴다. */
  function wake() {
    if (document.visibilityState !== "visible") return;
    const state = store.getState();
    if (!state.isPlaying || !state.currentGenre) return;
    if (audio.ended) next();
    else if (audio.error) reload();
    else if (audio.paused) play();
  }

  function release() {
    dropPrefetch();
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    pendingSeek = 0;
    if (playingBlobUrl) URL.revokeObjectURL(playingBlobUrl);
    playingBlobUrl = null;
  }

  const listeners: [string, () => void][] = [
    ["timeupdate", onTimeUpdate],
    ["ended", onEnded],
    ["loadedmetadata", onLoadedMetadata],
    ["pause", onPause],
    ["play", onPlay],
    ["error", onError],
  ];
  listeners.forEach(([type, fn]) => audio.addEventListener(type, fn));
  window.addEventListener("online", wake);
  document.addEventListener("visibilitychange", wake);
  const timer = setInterval(tick, TICK_MS);

  return {
    startGenre: (genre) => {
      store.getState().selectGenre(genre);
      loadCurrent();
    },
    resume: () => {
      if (!store.getState().currentGenre) return;
      store.getState().play();
      if (!audio.getAttribute("src")) loadCurrent();
      else if (audio.error) reload();
      else play();
    },
    pauseAudio: () => {
      store.getState().pause();
      audio.pause();
    },
    next,
    release,
    destroy: () => {
      clearInterval(timer);
      listeners.forEach(([type, fn]) => audio.removeEventListener(type, fn));
      window.removeEventListener("online", wake);
      document.removeEventListener("visibilitychange", wake);
      release();
    },
  };
}
