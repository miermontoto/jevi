<script lang="ts">
  // escáner con BarcodeDetector (chrome android, safari 17+) o, sin él (firefox, safari en ios), con zxing cargado
  // bajo demanda sobre fotogramas del vídeo: cámara trasera y un intento cada DETECT_MS hasta leer un ean/upc. sin
  // cámara (o sin poder cargar zxing) lo dice y queda el código tecleado. la cámara se apaga al leer o al desmontar
  import { onMount } from 'svelte';
  import { m } from '$lib/paraglide/messages';

  interface DetectedBarcode {
    rawValue: string;
  }
  interface BarcodeDetectorLike {
    detect(source: HTMLVideoElement): Promise<DetectedBarcode[]>;
  }
  type BarcodeDetectorCtor = new (options: { formats: string[] }) => BarcodeDetectorLike;
  type Detect = (video: HTMLVideoElement) => Promise<string | null>;

  let { onDetect }: { onDetect: (code: string) => void } = $props();

  const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e'];
  const DETECT_MS = 250;
  const CAMERA: MediaStreamConstraints = { video: { facingMode: 'environment' }, audio: false };
  // ancho del fotograma que lee zxing: más no lee mejor un código 1d y cuesta más por intento
  const FRAME_WIDTH = 640;

  let video = $state<HTMLVideoElement>();
  let problem = $state<'unsupported' | 'camera' | null>(null);

  const native =
    (detector: BarcodeDetectorLike): Detect =>
    async (source) =>
      (await detector.detect(source).catch(() => []))[0]?.rawValue ?? null;

  async function fallback(): Promise<Detect> {
    const { decodeFrame } = await import('$lib/zxing');
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('sin canvas 2d');
    return async (source) => {
      if (!source.videoWidth) return null;
      canvas.width = Math.min(FRAME_WIDTH, source.videoWidth);
      canvas.height = Math.round((source.videoHeight * canvas.width) / source.videoWidth);
      context.drawImage(source, 0, 0, canvas.width, canvas.height);
      return decodeFrame(context.getImageData(0, 0, canvas.width, canvas.height));
    };
  }

  onMount(() => {
    if (!navigator.mediaDevices?.getUserMedia) {
      problem = 'unsupported';
      return;
    }
    const Detector = (globalThis as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;
    let stopped = false;
    const stop = () => {
      stopped = true;
      clearInterval(timer);
      stream?.getTracks().forEach((track) => track.stop());
    };

    const detecting = Detector ? Promise.resolve(native(new Detector({ formats: FORMATS }))) : fallback();
    detecting
      .catch((err: unknown) => {
        console.error('[barcode] lector no disponible:', err);
        problem = 'unsupported';
        return null;
      })
      .then(async (detect) => {
        if (!detect || stopped) return;
        stream = await navigator.mediaDevices.getUserMedia(CAMERA);
        if (stopped || !video) return stop();
        video.srcObject = stream;
        await video.play();
        let reading = false;
        timer = setInterval(async () => {
          if (reading || stopped) return;
          reading = true;
          const code = await detect(video!);
          reading = false;
          if (!code || stopped) return;
          stop();
          onDetect(code);
        }, DETECT_MS);
      })
      .catch((err: unknown) => {
        console.error('[barcode] cámara no disponible:', err);
        problem = 'camera';
      });
    return stop;
  });
</script>

{#if problem}
  <p class="muted" role="status">{problem === 'unsupported' ? m.barcode_unsupported() : m.barcode_camera_error()}</p>
{:else}
  <p class="muted">{m.barcode_scanning()}</p>
  <!-- svelte-ignore a11y_media_has_caption -->
  <video bind:this={video} muted playsinline></video>
{/if}

<style>
  video {
    width: 100%;
    max-height: 40vh;
    object-fit: cover;
    border-radius: var(--radius);
    background: #000;
  }
</style>
