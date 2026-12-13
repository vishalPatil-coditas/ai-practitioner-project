import { useEffect, useRef, useState } from 'react';

interface Detector { detect(src: CanvasImageSource): Promise<{ rawValue: string }[]> }
type DetectorCtor = new (o: { formats: string[] }) => Detector;

/** Whether this browser can decode QR codes from the camera (the native BarcodeDetector API; no WASM bundle). */
export const cameraScanSupported = (): boolean =>
  typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && 'BarcodeDetector' in window;

/** Starts the rear camera and calls onCode once per distinct value. Stops the stream on unmount. */
export function useQrCamera(active: boolean, onCode: (value: string) => void) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  const cb = useRef(onCode);
  cb.current = onCode;

  useEffect(() => {
    if (!active || !cameraScanSupported()) return;
    let stream: MediaStream | undefined;
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const Ctor = (window as unknown as { BarcodeDetector: DetectorCtor }).BarcodeDetector;
    const detector = new Ctor({ formats: ['qr_code'] });
    let last = '';
    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (stop || !video.current) return;
        video.current.srcObject = stream;
        await video.current.play();
        const tick = async () => {
          if (stop || !video.current) return;
          try {
            const found = await detector.detect(video.current);
            const v = found[0]?.rawValue;
            if (v && v !== last) { last = v; cb.current(v); }
          } catch { /* a frame that cannot be decoded is skipped */ }
          timer = setTimeout(() => void tick(), 250);
        };
        void tick();
      } catch (e) {
        setError(e instanceof DOMException && e.name === 'NotAllowedError' ? 'Camera permission was denied. Type or paste the code instead.' : 'The camera could not be started. Type or paste the code instead.');
      }
    })();
    return () => { stop = true; if (timer) clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); };
  }, [active]);

  return { video, error };
}
