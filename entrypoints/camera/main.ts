// The camera bubble's contents, shown in a small frame over the device screen while recording, so
// the tab recording picks it up. It reports to the page whether the camera works: some sites block
// the camera in frames (Permissions-Policy), and then the recorder draws the camera instead.
import type { CameraStatus } from '@/lib/record';

const video = document.querySelector('video')!;
let stream: MediaStream | null = null;

/** Only "it works" or "it does not": nothing about the camera itself reaches the page. */
function report(status: CameraStatus) {
  parent.postMessage({ source: 'device-lab-camera', status }, '*');
}

async function start() {
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 640 }, height: { ideal: 640 }, facingMode: 'user' },
      audio: false,
    });
    video.srcObject = stream;
    await video.play();
    report('ok');
  } catch (e) {
    report(e instanceof DOMException && e.name === 'NotFoundError' ? 'missing' : 'blocked');
  }
}

// Turn the camera off as soon as the bubble is removed.
addEventListener('pagehide', () => stream?.getTracks().forEach((t) => t.stop()));
void start();
