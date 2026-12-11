import { useEffect, useRef, useState } from 'react';
import { Flashlight, Keyboard, X } from 'lucide-react';
import { validGtin } from '@kaloria/shared';
import { Button } from './ui';

interface Props {
  onDetected: (code: string) => void;
  onClose: () => void;
}

type Detector = { detect: (src: CanvasImageSource) => Promise<{ rawValue: string }[]> };
declare global {
  interface Window {
    BarcodeDetector?: {
      new (opts: { formats: string[] }): Detector;
      getSupportedFormats?: () => Promise<string[]>;
    };
  }
}

const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e'];

/** UPC-A (12) → EAN-13 kiegészítés nem kell: a szerver mindkettőt elfogadja. */
const clean = (s: string) => s.replace(/\D/g, '');

/**
 * Kamerás vonalkód-olvasó. Natív BarcodeDetector (Chrome/Android, Safari 17+), egyébként ZXing.
 * Kétszer egymás után azonos, érvényes ellenőrzőjegyű kód kell az elfogadáshoz (hibás olvasás ellen).
 */
export function BarcodeScanner({ onDetected, onClose }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [manual, setManual] = useState(false);
  const [code, setCode] = useState('');
  const [torch, setTorch] = useState<boolean | null>(null);
  const trackRef = useRef<MediaStreamTrack | null>(null);
  const done = useRef(false);

  useEffect(() => {
    if (manual) return;
    let stop = () => {};
    let cancelled = false;
    let last = '';
    const accept = (raw: string) => {
      const c = clean(raw);
      if (done.current || !validGtin(c)) return;
      if (c === last) {
        done.current = true;
        navigator.vibrate?.(60);
        onDetected(c);
      } else last = c;
    };

    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError('A kamera ebben a böngészőben nem érhető el. Add meg a számot kézzel.');
        return;
      }
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
      } catch (e) {
        const name = (e as Error).name;
        setError(
          name === 'NotAllowedError'
            ? 'Nincs engedély a kamerához. Engedélyezd a böngésző beállításaiban, vagy add meg a számot kézzel.'
            : 'A kamera nem indítható. Add meg a számot kézzel.',
        );
        return;
      }
      if (cancelled) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const video = videoRef.current!;
      video.srcObject = stream;
      await video.play().catch(() => undefined);
      const track = stream.getVideoTracks()[0] ?? null;
      trackRef.current = track;
      const caps = (track?.getCapabilities?.() ?? {}) as { torch?: boolean };
      if (caps.torch) setTorch(false);
      stop = () => stream.getTracks().forEach((t) => t.stop());

      const native = window.BarcodeDetector;
      const nativeFormats = native?.getSupportedFormats
        ? await native.getSupportedFormats().catch(() => [])
        : [];
      if (native && FORMATS.some((f) => nativeFormats.includes(f))) {
        const det = new native({ formats: FORMATS.filter((f) => nativeFormats.includes(f)) });
        let raf = 0;
        const tick = async () => {
          if (cancelled || done.current) return;
          if (video.readyState >= 2) {
            try {
              const found = await det.detect(video);
              if (found[0]) accept(found[0].rawValue);
            } catch {
              /* egy-egy képkocka hibája nem gond */
            }
          }
          raf = window.setTimeout(tick, 120);
        };
        void tick();
        const prev = stop;
        stop = () => {
          clearTimeout(raf);
          prev();
        };
      } else {
        // ZXing fallback – csak itt töltjük be (külön chunk)
        const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([
          import('@zxing/browser'),
          import('@zxing/library'),
        ]);
        if (cancelled) return;
        const hints = new Map();
        hints.set(DecodeHintType.POSSIBLE_FORMATS, [
          BarcodeFormat.EAN_13,
          BarcodeFormat.EAN_8,
          BarcodeFormat.UPC_A,
          BarcodeFormat.UPC_E,
        ]);
        const reader = new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: 100 });
        const controls = await reader.decodeFromVideoElement(video, (res) => {
          if (res) accept(res.getText());
        });
        const prev = stop;
        stop = () => {
          controls.stop();
          prev();
        };
      }
    })();

    return () => {
      cancelled = true;
      stop();
    };
  }, [manual, onDetected]);

  const submitManual = () => {
    const c = clean(code);
    if (!validGtin(c)) {
      setError('Ellenőrizd a számot – a vonalkód ellenőrzőjegye nem stimmel.');
      return;
    }
    onDetected(c);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-black text-white"
      role="dialog"
      aria-label="Vonalkód beolvasása"
    >
      <div className="flex items-center justify-between p-4 pt-[max(1rem,env(safe-area-inset-top))]">
        <p className="font-medium">Vonalkód beolvasása</p>
        <button onClick={onClose} className="rounded-full bg-white/10 p-2" aria-label="Bezárás">
          <X className="h-5 w-5" />
        </button>
      </div>

      {!manual ? (
        <div className="relative flex-1 overflow-hidden">
          <video ref={videoRef} className="h-full w-full object-cover" playsInline muted aria-hidden />
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="relative h-40 w-[78%] max-w-sm rounded-3xl border-2 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]">
              <div className="absolute inset-x-4 top-1/2 h-0.5 animate-pulse bg-brand-400" />
            </div>
          </div>
          {error && (
            <p className="absolute inset-x-4 bottom-6 rounded-2xl bg-black/70 p-4 text-sm" role="alert">
              {error}
            </p>
          )}
        </div>
      ) : (
        <form
          className="flex flex-1 flex-col gap-4 p-6"
          onSubmit={(e) => {
            e.preventDefault();
            submitManual();
          }}
        >
          <label htmlFor="barcode-input" className="text-sm text-white/80">
            Vonalkód száma (EAN-13, EAN-8 vagy UPC-A)
          </label>
          <input
            id="barcode-input"
            autoFocus
            inputMode="numeric"
            value={code}
            onChange={(e) => setCode(clean(e.target.value).slice(0, 14))}
            className="h-14 rounded-2xl bg-white/10 px-4 text-center font-mono text-2xl tracking-widest focus:outline-none focus:ring-4 focus:ring-brand-400/40"
          />
          {error && (
            <p className="text-sm text-red-300" role="alert">
              {error}
            </p>
          )}
          <Button type="submit" size="lg" disabled={code.length < 8}>
            Keresés
          </Button>
        </form>
      )}

      <div className="flex justify-center gap-3 p-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        <Button
          variant="secondary"
          className="border-white/20 bg-white/10 text-white hover:bg-white/20"
          icon={<Keyboard className="h-4 w-4" />}
          onClick={() => {
            setError(null);
            setManual((m) => !m);
          }}
        >
          {manual ? 'Kamera' : 'Kézi bevitel'}
        </Button>
        {torch !== null && !manual && (
          <Button
            variant="secondary"
            className="border-white/20 bg-white/10 text-white hover:bg-white/20"
            icon={<Flashlight className="h-4 w-4" />}
            aria-pressed={torch}
            onClick={async () => {
              const t = trackRef.current;
              if (!t) return;
              await t
                .applyConstraints({ advanced: [{ torch: !torch } as MediaTrackConstraintSet] })
                .catch(() => undefined);
              setTorch(!torch);
            }}
          >
            Vaku
          </Button>
        )}
      </div>
    </div>
  );
}
