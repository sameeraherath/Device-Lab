// A small window that only asks Chrome for microphone or camera permission (`?kind=mic|camera`).
// The hidden recorder page and the camera bubble cannot show the prompt themselves, so it is asked
// for once here; after that they can use the device.
import type { RuntimeMessage } from '@/lib/messages';
import { setMediaGranted, type MediaKind } from '@/lib/storage';

const kind: MediaKind =
  new URLSearchParams(location.search).get('kind') === 'camera' ? 'camera' : 'mic';
const TEXT = {
  mic: {
    name: 'microphone',
    title: 'Allow the microphone',
    asking: 'to record your voice',
    missing: 'No microphone was found. Connect one, then try again.',
  },
  camera: {
    name: 'camera',
    title: 'Allow the camera',
    asking: 'to show your camera in the recording',
    missing: 'No camera was found. Connect one, then try again.',
  },
}[kind];

const status = document.getElementById('status')!;
const retry = document.getElementById('retry') as HTMLButtonElement;
document.title = `${TEXT.title} – Device Lab`;
document.getElementById('title')!.textContent = TEXT.title;
status.textContent = `Chrome is asking for permission. Choose Allow ${TEXT.asking}.`;

function report(ok: boolean, error?: string) {
  // Saved here too, so the answer is kept even if the background worker was restarted meanwhile.
  void setMediaGranted(kind, ok);
  void browser.runtime
    .sendMessage({
      type: 'media-result',
      kind,
      ok,
      ...(error ? { error } : {}),
    } satisfies RuntimeMessage)
    .catch(() => {});
}

async function ask() {
  retry.hidden = true;
  try {
    const stream = await navigator.mediaDevices.getUserMedia(
      kind === 'camera' ? { video: true } : { audio: true },
    );
    stream.getTracks().forEach((t) => t.stop());
    status.textContent = `${TEXT.name[0]!.toUpperCase()}${TEXT.name.slice(1)} allowed. You can close this window.`;
    report(true);
  } catch (e) {
    const denied = e instanceof DOMException && /NotAllowed|Security/.test(e.name);
    const notFound = e instanceof DOMException && e.name === 'NotFoundError';
    const message = denied
      ? `The ${TEXT.name} is blocked. Allow it for Device Lab in Chrome’s site settings, then try again.`
      : notFound
        ? TEXT.missing
        : `The ${TEXT.name} could not be used.`;
    status.textContent = message;
    retry.hidden = false;
    report(false, message);
  }
}

// Chrome stops an idle background worker after about 30 seconds, and it is waiting for this answer.
// A message every 20 seconds keeps it awake while the window is open.
setInterval(() => {
  void browser.runtime.sendMessage({ type: 'keepalive' } satisfies RuntimeMessage).catch(() => {});
}, 20_000);

retry.addEventListener('click', () => void ask());
void ask();
