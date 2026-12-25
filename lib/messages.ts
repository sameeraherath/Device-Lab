import type { MediaKind } from './storage';

// Typed messages sent from the content script to the background worker.
export type RuntimeMessage =
  | { type: 'close' } // last window closed: drop the header rule
  | { type: 'capture' } // take a PNG screenshot of the tab's visible area
  | { type: 'record-start'; options: RecordStartOptions } // start recording one device's screen
  | { type: 'record-stop' } // stop the recording and open the review page
  | { type: 'record-pause' } // pause the recording (nothing is recorded until resumed)
  | { type: 'record-resume' }
  | { type: 'request-media'; kind: MediaKind } // ask for mic or camera permission (small window)
  | { type: 'media-result'; kind: MediaKind; ok: boolean; error?: string } // the answer, from it
  | { type: 'keepalive' }; // sent while the permission window is open, so the worker stays awake

export type CaptureResponse = { ok: true; dataUrl: string } | { ok: false; error: string };

/** Rectangle in CSS pixels, relative to the tab's viewport. */
export interface ViewRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RecordStartOptions {
  /** The device screen to record, in CSS px relative to the viewport. */
  rect: ViewRect;
  /**
   * The tab's viewport in CSS px, to turn the video's pixels back into CSS px. `w` includes the
   * page's scrollbar (innerWidth), `clientW` does not; the recorder uses whichever matches.
   */
  viewport: { w: number; h: number; clientW: number };
  /** Device pixels per CSS px (includes page zoom). */
  dpr: number;
  /** Name used in the review page and the file name. */
  deviceName: string;
  /**
   * Video pixels to leave out on every side. A device shown scaled down is smoothed across about
   * one more pixel at its edges, so 1 keeps those blended edge pixels out of the video.
   */
  trim: number;
  /** Output size and bitrate preset. */
  quality: 'good' | 'better' | 'best';
  fps: 30 | 60;
  /** Record the microphone (permission must already be granted). */
  mic: boolean;
  /** Record the sound the page plays. */
  pageAudio: boolean;
  /**
   * The page blocks the camera bubble, so the recorder draws the camera itself, as a circle at
   * this rectangle (CSS px of the viewport, like `rect`). Camera permission is already granted.
   */
  camera?: { rect: ViewRect };
  /**
   * Record the device with its frame: `rect` is then the whole device, and `mask` is a PNG data URL
   * whose alpha is the device's shape (taken once at the start; the device cannot move meanwhile).
   */
  frame?: {
    mask: string;
    /** A colour (#rrggbb) around the device, or `null` for a transparent video. */
    color: string | null;
    /** Space around the device, as a share of its longer side. */
    padding: number;
  };
}

export type RecordResponse = { ok: true } | { ok: false; error: string };
export type MediaResponse = { ok: true } | { ok: false; error: string };

// Messages between the background worker and the offscreen recorder. `target` keeps them from
// being handled by any other extension page.
export type OffscreenMessage =
  | {
      target: 'offscreen';
      type: 'offscreen-start';
      streamId: string;
      options: RecordStartOptions;
    }
  | { target: 'offscreen'; type: 'offscreen-stop' }
  | { target: 'offscreen'; type: 'offscreen-pause' }
  | { target: 'offscreen'; type: 'offscreen-resume' };

export type OffscreenStartResponse = { ok: true } | { ok: false; error: string };
export type OffscreenStopResponse = { ok: true; id: string } | { ok: false; error: string };

export function sendMessage(message: RuntimeMessage): void {
  void browser.runtime.sendMessage(message).catch(() => {});
}

/** Asks the background worker for a screenshot of the visible tab (a PNG data URL). */
export async function captureTab(): Promise<CaptureResponse> {
  try {
    const response = (await browser.runtime.sendMessage({
      type: 'capture',
    } satisfies RuntimeMessage)) as CaptureResponse | undefined;
    return response ?? { ok: false, error: 'The capture service did not answer.' };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Asks the background worker to start, pause, resume or stop recording; answers when done. */
export async function sendRecordMessage(
  message: Extract<
    RuntimeMessage,
    { type: 'record-start' | 'record-stop' | 'record-pause' | 'record-resume' }
  >,
): Promise<RecordResponse> {
  try {
    const response = (await browser.runtime.sendMessage(message)) as RecordResponse | undefined;
    return response ?? { ok: false, error: 'The recording service did not answer.' };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Asks for mic or camera permission. Opens a small window the first time; answers when decided. */
export async function requestMedia(kind: MediaKind): Promise<MediaResponse> {
  try {
    const response = (await browser.runtime.sendMessage({
      type: 'request-media',
      kind,
    } satisfies RuntimeMessage)) as MediaResponse | undefined;
    return response ?? { ok: false, error: 'The permission service did not answer.' };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Name of the connection the page keeps open while it records (see the background worker). */
export const RECORDING_PORT = 'device-lab-recording';
