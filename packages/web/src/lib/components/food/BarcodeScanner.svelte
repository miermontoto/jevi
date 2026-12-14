<script lang="ts">
  // escáner con BarcodeDetector (chrome android, safari 17+): cámara trasera y un intento cada DETECT_MS hasta leer
  // un ean/upc. sin BarcodeDetector o sin cámara lo dice y queda el código tecleado. la cámara se apaga al leer o al
  // desmontar
  import { onMount } from 'svelte';
  import { m } from '$lib/paraglide/messages';

  interface DetectedBarcode {
    rawValue: string;
  }
  interface BarcodeDetectorLike {
    detect(source: HTMLVideoElement): Promise<DetectedBarcode[]>;
  }
  type BarcodeDetectorCtor = new (options: { formats: string[] }) => BarcodeDetectorLike;

  let { onDetect }: { onDetect: (code: string) => void } = $props();

  const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e'];
  const DETECT_MS = 250;
  const CAMERA: MediaStreamConstraints = { video: { facingMode: 'environment' }, audio: false };

  let video = $state<HTMLVideoElement>();
  let problem = $state<'unsupported' | 'camera' | null>(null);

  onMount(() => {
    const Detector = (globalThis as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
    if (!Detector || !navigator.mediaDevices?.getUserMedia) {
      problem = 'unsupported';
      return;
    }
    const detector = new Detector({ formats: FORMATS });
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;
    let stopped = false;
    const stop = () => {
      stopped = true;
      clearInterval(timer);
      stream?.getTracks().forEach((track) => track.stop());
    };

    navigator.mediaDevices
      .getUserMedia(CAMERA)
      .then(async (media) => {
        stream = media;
        if (stopped || !video) return stop();
        video.srcObject = media;
        await video.play();
        timer = setInterval(async () => {
          const [code] = await detector.detect(video!).catch(() => []);
          if (!code?.rawValue || stopped) return;
          stop();
          onDetect(code.rawValue);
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
