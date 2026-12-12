/**
 * 음악 엔진 — 모바일 연속재생 회귀 테스트 (REQ-0012)
 *
 * FakeAudio 는 iOS 정책을 흉내낸다: 사용자 탭(gesture) 안에서 play() 된 적 있는
 * 엘리먼트만 이후 탭 없이 재생할 수 있다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMusicEngine, type MusicEngine } from "@/components/music/music-engine";
import { useMusicPlayer } from "@/hooks/use-music-player";
import type { MusicGenre } from "@/types/music";

let gesture = false;

class FakeAudio extends EventTarget {
  paused = true;
  ended = false;
  error: { code: number } | null = null;
  loop = false;
  volume = 1;
  currentTime = 0;
  duration = 200;
  bufferedEnd = 200;
  unlocked = false;
  playCalls: string[] = [];
  private _src = "";

  get buffered() {
    return { length: 1, end: () => this.bufferedEnd };
  }
  get src() {
    return this._src;
  }
  set src(v: string) {
    this._src = v;
    this.paused = true;
    this.ended = false;
    this.error = null;
    this.currentTime = 0;
  }
  getAttribute() {
    return this._src || null;
  }
  removeAttribute() {
    this._src = "";
  }
  load() {}
  play() {
    if (gesture) this.unlocked = true;
    if (!this.unlocked) return Promise.reject(new DOMException("blocked", "NotAllowedError"));
    this.playCalls.push(this._src);
    this.paused = false;
    this.dispatchEvent(new Event("play"));
    return Promise.resolve();
  }
  pause() {
    if (this.paused) return;
    this.paused = true;
    this.dispatchEvent(new Event("pause"));
  }
  at(t: number) {
    this.currentTime = t;
    this.dispatchEvent(new Event("timeupdate"));
  }
  finish() {
    this.currentTime = this.duration;
    this.ended = true;
    this.paused = true;
    this.dispatchEvent(new Event("pause"));
    this.dispatchEvent(new Event("ended"));
  }
}

const track = (n: number) => ({ title: `t${n}`, composer: "c", url: `/music/${n}.mp3`, duration: 200 });
const JAZZ: MusicGenre = { id: "jazz", name: "재즈", emoji: "🎷", tracks: [track(1), track(2), track(3)] };
const RAIN: MusicGenre = { id: "rain", name: "빗소리", emoji: "🌧️", ambience: true, tracks: [track(9)] };

const state = () => useMusicPlayer.getState();
const currentUrl = () => state().currentGenre?.tracks[state().currentTrack()].url;

let audio: FakeAudio;
let engine: MusicEngine;

function tap(fn: () => void) {
  gesture = true;
  fn();
  gesture = false;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(new Blob(["x"]))));
  let n = 0;
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:${++n}`);
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  audio = new FakeAudio();
  engine = createMusicEngine(audio as unknown as HTMLAudioElement);
});

afterEach(() => {
  engine.destroy();
  state().close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("music engine", () => {
  it("탭 안에서 동기적으로 재생을 시작한다", () => {
    tap(() => engine.startGenre(JAZZ));
    expect(audio.playCalls).toEqual([currentUrl()]);
  });

  it("곡이 끝나면 탭 없이 ended 안에서 바로 다음 곡을 재생한다", () => {
    tap(() => engine.startGenre(JAZZ));
    for (let i = 2; i <= 8; i++) {
      audio.finish();
      expect(audio.playCalls).toHaveLength(i);
      expect(audio.src).toBe(currentUrl());
      expect(audio.paused).toBe(false);
      expect(state().isPlaying).toBe(true);
    }
  });

  it("곡 끝 무렵 받아 둔 다음 곡을 네트워크 없이 재생한다", async () => {
    tap(() => engine.startGenre(JAZZ));
    audio.at(100);
    expect(fetch).not.toHaveBeenCalled();
    audio.at(150);
    audio.at(151);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(0);
    audio.finish();
    expect(audio.src).toBe("blob:1");
    // Blob 재생이 실패하면 원래 URL 로 대체
    audio.error = { code: 4 };
    audio.dispatchEvent(new Event("error"));
    expect(audio.src).toBe(currentUrl());
    expect(audio.paused).toBe(false);
  });

  it("현재 곡 버퍼링이 덜 끝났으면 선다운로드를 미룬다", () => {
    tap(() => engine.startGenre(JAZZ));
    audio.bufferedEnd = 160;
    audio.at(150);
    expect(fetch).not.toHaveBeenCalled();
    audio.at(185);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("백색소음은 네이티브 loop, 음악 채널로 바꾸면 해제한다", () => {
    tap(() => engine.startGenre(RAIN));
    expect(audio.loop).toBe(true);
    tap(() => engine.startGenre(JAZZ));
    expect(audio.loop).toBe(false);
  });

  it("외부 정지(이어폰 분리·통화)는 UI 에 반영하고 임의로 되살리지 않는다", () => {
    tap(() => engine.startGenre(JAZZ));
    audio.pause();
    expect(state().isPlaying).toBe(false);
    vi.advanceTimersByTime(60_000);
    expect(audio.paused).toBe(true);
    // OS 가 스스로 재개하면 UI 도 따라간다
    audio.play();
    expect(state().isPlaying).toBe(true);
  });

  it("일시정지 중 다음 곡은 곡만 바꾸고 재생하지 않는다", () => {
    tap(() => engine.startGenre(JAZZ));
    engine.pauseAudio();
    engine.next();
    expect(audio.src).toBe(currentUrl());
    expect(audio.paused).toBe(true);
  });

  it("진행이 멈추면 듣던 위치에서 다시 잇는다", () => {
    tap(() => engine.startGenre(JAZZ));
    audio.at(80);
    vi.advanceTimersByTime(2000);
    vi.advanceTimersByTime(8000);
    expect(audio.playCalls).toHaveLength(1);
    vi.advanceTimersByTime(2000);
    expect(audio.playCalls).toHaveLength(2);
    audio.dispatchEvent(new Event("loadedmetadata"));
    expect(audio.currentTime).toBe(80);
  });

  it("ended 이벤트를 놓쳐도 다음 곡으로 넘어간다", () => {
    tap(() => engine.startGenre(JAZZ));
    audio.ended = true;
    audio.paused = true;
    vi.advanceTimersByTime(2000);
    expect(audio.playCalls).toHaveLength(2);
  });

  it("계속 오류가 나면 재시도 후 정지한다", () => {
    tap(() => engine.startGenre(JAZZ));
    for (let i = 0; i < 20; i++) {
      audio.error = { code: 4 };
      vi.advanceTimersByTime(2000);
    }
    expect(audio.playCalls).toHaveLength(4);
    expect(state().isPlaying).toBe(false);
  });
});
