// Content-side recording control for one device window. The background worker and the offscreen
// recorder do the capturing; this measures the device's screen, keeps the window on top and
// untouched while recording, and exposes the state to the UI.
import { useEffect, useState } from 'preact/hooks';
import { runAutoScroll, type AutoScroll } from './autoScroll';
import { CaptureError, assertInView, captureWindow, measure } from './capture';
import { RECORDING_PORT, requestMic, sendRecordMessage, type RecordStartOptions } from './messages';
import { PADDING_SHARE, getMicGranted, type RecordPrefs } from './storage';

export type RecordPhase = 'idle' | 'countdown' | 'starting' | 'recording' | 'paused' | 'stopping';

export interface RecordState {
  phase: RecordPhase;
  /** The window being recorded. */
  windowId: number | null;
  /** Seconds left in the countdown (only in the `countdown` phase). */
  countdown: number;
  /** When the recording began (ms since epoch), for the timer. */
  startedAt: number | null;
  /** When the current pause began, and the paused time before it (left out of the timer). */
  pausedAt: number | null;
  pausedMs: number;
  /** The last error, shown until the next attempt. */
  error: string | null;
}

const IDLE: RecordState = {
  phase: 'idle',
  windowId: null,
  countdown: 0,
  startedAt: null,
  pausedAt: null,
  pausedMs: 0,
  error: null,
};

let state: RecordState = IDLE;
let cleanup: (() => void) | undefined;
let scroll: AutoScroll | undefined;
/** Held open while recording; if this page goes away, the background worker stops the recording. */
let port: ReturnType<typeof browser.runtime.connect> | undefined;
let pingTimer: number | undefined;

/**
 * Opens the recording connection. Chrome may still close it when it restarts the background
 * worker, so it reopens itself while recording, and a ping every 25 seconds keeps the worker awake.
 */
function openPort() {
  const p = browser.runtime.connect({ name: RECORDING_PORT });
  port = p;
  p.onDisconnect.addListener(() => {
    if (port === p && (state.phase === 'recording' || state.phase === 'paused')) openPort();
  });
  window.clearInterval(pingTimer);
  pingTimer = window.setInterval(() => {
    try {
      port?.postMessage('ping');
    } catch {
      // Disconnected; onDisconnect reopens it.
    }
  }, 25_000);
}

function closePort() {
  window.clearInterval(pingTimer);
  pingTimer = undefined;
  const p = port;
  port = undefined; // first, so onDisconnect does not reopen it
  p?.disconnect();
}
const listeners = new Set<() => void>();

function set(next: RecordState) {
  state = next;
  listeners.forEach((fn) => fn());
}

export const getRecordState = () => state;

export function subscribeRecord(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** Re-renders the component whenever the recording state changes. */
export function useRecordState(): RecordState {
  const [, tick] = useState(0);
  useEffect(() => subscribeRecord(() => tick((n) => n + 1)), []);
  return state;
}

/**
 * Starts recording the screen of one device window.
 * `target` is the window's root element (`.window`).
 */
export async function startRecording(
  target: HTMLElement,
  deviceName: string,
  prefs: Pick<
    RecordPrefs,
    | 'quality'
    | 'fps'
    | 'countdown'
    | 'autoScroll'
    | 'scrollSpeed'
    | 'mic'
    | 'pageAudio'
    | 'frame'
    | 'transparent'
    | 'bgColor'
    | 'padding'
  >,
): Promise<void> {
  if (state.phase !== 'idle') return;
  const windowId = Number(target.dataset.windowId);
  set({ ...IDLE, phase: 'starting', windowId });

  try {
    // The microphone has to be allowed before anything starts (asked once, in a small window).
    if (prefs.mic && !(await getMicGranted())) {
      const mic = await requestMic();
      if (!mic.ok) throw new CaptureError(mic.error);
    }

    // Count down first. Cancel (the button) or closing the window ends it.
    for (let left = prefs.countdown; left > 0; left--) {
      set({ ...IDLE, phase: 'countdown', windowId, countdown: left });
      await new Promise<void>((r) => setTimeout(r, 1000));
      if (getRecordState().phase !== 'countdown') return; // cancelled
    }
    set({ ...IDLE, phase: 'starting', windowId });

    if (target.hasAttribute('data-minimized')) {
      throw new CaptureError('Restore the window first, then start recording.');
    }
    // The part that is recorded: the screen alone, or the whole device with its frame.
    const cropEl = target.querySelector<HTMLElement>(prefs.frame ? '.device' : '.screen');
    if (!cropEl) throw new CaptureError('The device is not ready yet. Try again in a moment.');
    const rect = measure(cropEl);
    assertInView(rect);

    // The device's shape, once: the same white-then-black capture as a "device" screenshot.
    // Its alpha cuts the page behind out of every video frame.
    let frameOptions: RecordStartOptions['frame'];
    if (prefs.frame) {
      const shape = await captureWindow(target.getRootNode() as ShadowRoot, windowId, 'device');
      frameOptions = {
        mask: shape.canvas.toDataURL('image/png'),
        color: prefs.transparent ? null : prefs.bgColor,
        padding: prefs.transparent ? 0 : (PADDING_SHARE[prefs.padding] ?? 0),
      };
    }

    // Screen only: the look of a "screen" screenshot (square corners, no cutout). With the frame:
    // the look of a "device" screenshot (no shadows). Removed when it ends.
    target.setAttribute('data-capture-target', '');
    target.setAttribute('data-capture-mode', prefs.frame ? 'device' : 'screen');
    cleanup = () => {
      target.removeAttribute('data-capture-target');
      target.removeAttribute('data-capture-mode');
    };

    // Paint the capture look before the first video frame is taken.
    await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));

    const scaled =
      Math.abs(
        parseFloat(target.querySelector<HTMLElement>('.device-scale')?.style.scale || '1') - 1,
      ) > 0.001;
    const response = await sendRecordMessage({
      type: 'record-start',
      options: {
        rect,
        viewport: {
          w: window.innerWidth,
          h: window.innerHeight,
          clientW: document.documentElement.clientWidth || window.innerWidth,
        },
        dpr: window.devicePixelRatio || 1,
        deviceName,
        trim: scaled && !prefs.frame ? 1 : 0,
        quality: prefs.quality,
        fps: prefs.fps,
        mic: prefs.mic,
        pageAudio: prefs.pageAudio,
        ...(frameOptions ? { frame: frameOptions } : {}),
      },
    });
    if (!response.ok) throw new CaptureError(response.error);
    set({ ...IDLE, phase: 'recording', windowId, startedAt: Date.now() });
    openPort();

    // The crop is fixed on the screen, so a moved or resized device would record the wrong area.
    const watch = window.setInterval(() => {
      const now = measure(cropEl);
      const moved = ['x', 'y', 'w', 'h'].some(
        (k) => Math.abs(now[k as keyof typeof now] - rect[k as keyof typeof rect]) > 0.5,
      );
      if (moved) void stopRecording('Recording stopped because the device was moved or resized.');
    }, 250);
    const previous = cleanup;
    cleanup = () => {
      window.clearInterval(watch);
      scroll?.cancel();
      scroll = undefined;
      previous?.();
    };

    // Scroll the page down by itself, then stop the recording when it reaches the bottom.
    const frame = target.querySelector<HTMLIFrameElement>('iframe.frame');
    if (prefs.autoScroll && frame) {
      scroll = runAutoScroll(frame, prefs.scrollSpeed, () => void stopRecording());
    }
  } catch (e) {
    cleanup?.();
    cleanup = undefined;
    set({ ...IDLE, windowId, error: e instanceof Error ? e.message : String(e) });
  }
}

/** Stops the recording. The background worker then opens the review page. */
export async function stopRecording(note?: string): Promise<void> {
  if (state.phase !== 'recording' && state.phase !== 'paused') return;
  const { windowId } = state;
  set({ ...state, phase: 'stopping' });
  cleanup?.();
  cleanup = undefined;
  const response = await sendRecordMessage({ type: 'record-stop' });
  // Only after the stop is done, so the background worker does not see it as the page leaving.
  closePort();
  set({ ...IDLE, windowId, error: response.ok ? (note ?? null) : response.error });
}

/** Pauses the recording: nothing is recorded, and auto-scroll holds still, until resumed. */
export async function pauseRecording(): Promise<void> {
  if (state.phase !== 'recording') return;
  const response = await sendRecordMessage({ type: 'record-pause' });
  if (!response.ok || getRecordState().phase !== 'recording') return;
  scroll?.pause();
  set({ ...state, phase: 'paused', pausedAt: Date.now() });
}

export async function resumeRecording(): Promise<void> {
  if (state.phase !== 'paused') return;
  const response = await sendRecordMessage({ type: 'record-resume' });
  if (!response.ok || getRecordState().phase !== 'paused') return;
  scroll?.resume();
  set({
    ...state,
    phase: 'recording',
    pausedMs: state.pausedMs + Date.now() - (state.pausedAt ?? Date.now()),
    pausedAt: null,
  });
}

/** Cancels a countdown that has not started recording yet. */
export function cancelCountdown() {
  if (state.phase === 'countdown') set({ ...IDLE });
}

/** Stops a recording of a window that is closing, so the video is kept. */
export function stopIfRecording(windowId: number) {
  if (state.windowId !== windowId) return;
  if (state.phase === 'recording' || state.phase === 'paused') void stopRecording();
  else cancelCountdown();
}

/** Hides the last error message. */
export function dismissRecordError() {
  if (state.phase === 'idle' && state.error) set({ ...IDLE });
}
