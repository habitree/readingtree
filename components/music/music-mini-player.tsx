"use client";

/**
 * MusicMiniPlayer — 하단 미니 플레이어 UI + 재생 엔진 연결.
 *
 * 재생·곡 전환·복구 로직은 music-engine.ts(단일 audio)가 전담하고, 곡 순서는 스토어의
 * 셔플 큐가 결정한다. 컨트롤: 재생/일시정지 · 다음 곡 · 볼륨 · 종료.
 */

import { useRef, useEffect } from "react";
import { useMusicPlayer } from "@/hooks/use-music-player";
import { getMusicController, setMusicController } from "./music-controller";
import { createMusicEngine, type MusicEngine } from "./music-engine";
import { MusicOnlySheet } from "./music-only-sheet";
import { Pause, Play, SkipForward, Volume2, VolumeX, X } from "lucide-react";
import { cn } from "@/lib/utils";

/** 미니 플레이어 (음악만) */
export function MusicMiniPlayer() {
  const audioRef = useRef<HTMLAudioElement>(null);
  const engineRef = useRef<MusicEngine | null>(null);

  const {
    isVisible,
    isPlaying,
    currentGenre,
    currentTime,
    volume,
    isVolumeOpen,
    queue,
    queueIndex,
    setVolume,
    toggleVolume,
    openMusicSheet,
    close,
  } = useMusicPlayer();

  // 미니플레이어 높이 CSS 변수
  useEffect(() => {
    const h = isVisible && currentGenre ? "60px" : "0px";
    document.documentElement.style.setProperty("--music-player-height", h);
    return () => {
      document.documentElement.style.setProperty("--music-player-height", "0px");
    };
  }, [isVisible, currentGenre]);

  // 재생 엔진 생성 + 컨트롤러 등록 (사용자 제스처용)
  useEffect(() => {
    if (!audioRef.current) return;
    const engine = createMusicEngine(audioRef.current);
    engineRef.current = engine;
    setMusicController(engine);
    return () => {
      setMusicController(null);
      engineRef.current = null;
      engine.destroy();
    };
  }, []);

  // 종료(채널 해제) 시 오디오 소스 해제
  useEffect(() => {
    if (!currentGenre) engineRef.current?.release();
  }, [currentGenre]);

  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = volume;
  }, [volume]);

  // 현재 곡 (셔플 큐 기준)
  const currentTrackIndex = queue[queueIndex] ?? -1;
  const currentTrack = currentGenre?.tracks[currentTrackIndex] ?? null;

  // Media Session API
  useEffect(() => {
    if (!currentGenre || !("mediaSession" in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: currentTrack?.title ?? currentGenre.name,
      artist: currentTrack?.composer ?? "ReadingTree",
      album: `ReadingTree - ${currentGenre.name}`,
    });
    navigator.mediaSession.setActionHandler("play", () => getMusicController()?.resume());
    navigator.mediaSession.setActionHandler("pause", () => getMusicController()?.pauseAudio());
    navigator.mediaSession.setActionHandler("nexttrack", () => engineRef.current?.next());
  }, [currentGenre, currentTrack?.title, currentTrack?.composer]);

  // 잠금화면 재생 상태 — 곡 교체 중에도 "재생 중" 으로 유지
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    navigator.mediaSession.playbackState = !currentGenre
      ? "none"
      : isPlaying
        ? "playing"
        : "paused";
  }, [currentGenre, isPlaying]);

  function handlePlayToggle() {
    const ctrl = getMusicController();
    if (isPlaying) ctrl?.pauseAudio();
    else ctrl?.resume();
  }

  function handleVolumeChange(e: React.ChangeEvent<HTMLInputElement>) {
    setVolume(parseFloat(e.target.value));
  }

  const audioEl = <audio ref={audioRef} preload="auto" />;

  if (!isVisible || !currentGenre) {
    return (
      <>
        {audioEl}
        <MusicOnlySheet />
      </>
    );
  }

  // 현재 곡 내 진행률 (비대화형 표시용)
  const songProgress =
    currentTrack && currentTrack.duration > 0
      ? Math.max(0, Math.min(100, (currentTime / currentTrack.duration) * 100))
      : 0;

  return (
    <>
      {audioEl}

      <div
        className={cn(
          "fixed bottom-14 sm:bottom-16 lg:bottom-0 left-0 right-0 lg:left-64",
          "z-[45] border-t",
          "transition-transform duration-300",
          isVisible ? "translate-y-0" : "translate-y-full",
          "bg-background/98 backdrop-blur-md",
        )}
      >
        {/* 현재 곡 진행바 (비대화형) */}
        <div className="h-1 bg-muted">
          <div
            className="h-full rounded-r-full bg-primary transition-[width] duration-1000"
            style={{ width: `${songProgress}%` }}
          />
        </div>

        {/* 메인 컨텐츠 */}
        <div className="flex items-center gap-2 px-2.5 py-1.5 sm:px-4 sm:py-2">
          <button
            onClick={openMusicSheet}
            className="flex min-w-0 flex-1 items-center gap-2 text-left"
            title="음악 종류 변경"
          >
            <span className="w-10 h-10 shrink-0 rounded-xl bg-gradient-to-br from-primary/10 to-violet-500/10 flex items-center justify-center ring-1 ring-primary/10 shadow-sm">
              <span className="text-lg" aria-hidden>{currentGenre.emoji}</span>
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-medium truncate leading-tight">
                {currentTrack ? `${currentTrack.composer} — ${currentTrack.title}` : currentGenre.name}
              </span>
              <span className="block text-[11px] text-muted-foreground truncate mt-0.5 leading-tight">
                {currentGenre.emoji} {currentGenre.name} · 종류 변경
              </span>
            </span>
          </button>

          <div className="flex items-center gap-px shrink-0">
            <button
              onClick={handlePlayToggle}
              className={cn(
                "w-9 h-9 flex items-center justify-center rounded-full transition-all duration-200 shadow-sm",
                "bg-gradient-to-br from-primary to-emerald-600 text-primary-foreground shadow-primary/25",
                "hover:scale-105 active:scale-95",
              )}
              title={isPlaying ? "일시정지" : "재생"}
            >
              {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
            </button>

            <button
              onClick={() => engineRef.current?.next()}
              className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-muted transition-colors"
              title="다음 곡"
              aria-label="다음 곡"
            >
              <SkipForward className="w-3.5 h-3.5 text-muted-foreground" />
            </button>

            <button
              onClick={toggleVolume}
              className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-muted transition-colors"
              title="음량 조절"
            >
              {volume === 0 ? (
                <VolumeX className="w-3.5 h-3.5 text-muted-foreground" />
              ) : (
                <Volume2 className="w-3.5 h-3.5 text-muted-foreground" />
              )}
            </button>

            <button
              onClick={close}
              className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-destructive/10 text-muted-foreground hover:text-destructive transition-colors"
              title="음악 종료"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {isVolumeOpen && (
          <div className="flex items-center gap-3 px-4 pb-2 pt-0.5">
            <VolumeX
              className="w-3.5 h-3.5 text-muted-foreground shrink-0 cursor-pointer"
              onClick={() => setVolume(0)}
            />
            <input
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={volume}
              onChange={handleVolumeChange}
              className="flex-1 h-1.5 bg-muted rounded-full appearance-none cursor-pointer accent-primary
                [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:h-4
                [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-primary [&::-webkit-slider-thumb]:shadow-sm"
            />
            <Volume2
              className="w-3.5 h-3.5 text-muted-foreground shrink-0 cursor-pointer"
              onClick={() => setVolume(0.7)}
            />
            <span className="text-[10px] text-muted-foreground tabular-nums w-7 text-right">
              {Math.round(volume * 100)}
            </span>
          </div>
        )}
      </div>

      <MusicOnlySheet />
    </>
  );
}
