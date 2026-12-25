// The camera bubble over the device screen while recording with the camera. It is a frame with the
// extension's camera page, so you see yourself and the tab recording records it as it is. If the
// site blocks the camera there, the bubble becomes a placeholder and the recorder draws the camera
// in the same spot. Drag it to another corner (not in that fallback, where the spot is fixed).
import { useEffect, useRef, useState } from 'preact/hooks';
import {
  reportCameraStatus,
  setCameraCorner,
  type CameraStatus,
  type RecordState,
} from '@/lib/record';
import type { CameraCorner, CameraSize } from '@/lib/storage';

/** Bubble width as a share of the screen width. */
const SIZE_SHARE: Record<CameraSize, number> = { small: 0.22, medium: 0.3, large: 0.38 };

interface Props {
  camera: NonNullable<RecordState['camera']>;
}

export function CameraBubble({ camera }: Props) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ dx: number; dy: number } | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  // A fresh, unguessable address for each Device Lab session (use_dynamic_url).
  const [src] = useState(() => browser.runtime.getURL('/camera.html'));
  const fallback = camera.status === 'fallback';

  useEffect(() => {
    const origin = new URL(src).origin;
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== origin || e.source !== frameRef.current?.contentWindow) return;
      const status = (e.data as { source?: string; status?: CameraStatus } | null)?.status;
      if ((e.data as { source?: string })?.source !== 'device-lab-camera') return;
      if (status === 'ok' || status === 'blocked' || status === 'missing') {
        reportCameraStatus(status);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [src]);

  // Drag: follow the pointer, then snap to the nearest corner of the screen.
  const onPointerDown = (e: PointerEvent) => {
    if (fallback || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation(); // not a window drag
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    start.current = { x: e.clientX, y: e.clientY };
    setDrag({ dx: 0, dy: 0 });
  };
  const onPointerMove = (e: PointerEvent) => {
    if (!start.current) return;
    setDrag({ dx: e.clientX - start.current.x, dy: e.clientY - start.current.y });
  };
  const onPointerUp = (e: PointerEvent) => {
    if (!start.current) return;
    start.current = null;
    setDrag(null);
    const area = boxRef.current?.parentElement?.getBoundingClientRect();
    if (!area) return;
    const right = e.clientX > area.left + area.width / 2;
    const bottom = e.clientY > area.top + area.height / 2;
    setCameraCorner(`${bottom ? 'bottom' : 'top'}-${right ? 'right' : 'left'}` as CameraCorner);
  };

  // The pointer moves in screen pixels; the bubble lives inside the scaled device.
  const scale = (() => {
    const el = boxRef.current?.closest<HTMLElement>('.device-scale');
    return parseFloat(el?.style.scale || '1') || 1;
  })();

  return (
    <div
      ref={boxRef}
      class="camera-bubble"
      data-corner={camera.corner}
      data-fallback={fallback ? '' : undefined}
      data-dragging={drag ? '' : undefined}
      style={{
        inlineSize: `${SIZE_SHARE[camera.size] * 100}%`,
        ...(drag ? { translate: `${drag.dx / scale}px ${drag.dy / scale}px` } : {}),
      }}
      title={fallback ? undefined : 'Drag to another corner'}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onLostPointerCapture={() => {
        start.current = null;
        setDrag(null);
      }}
    >
      {!fallback && (
        <iframe ref={frameRef} src={src} allow="camera" title="Your camera" tabIndex={-1} />
      )}
    </div>
  );
}
