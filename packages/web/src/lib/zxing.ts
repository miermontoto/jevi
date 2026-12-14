// lector ean/upc en js puro para los navegadores sin BarcodeDetector (firefox, safari en ios): solo los lectores 1d
// de @zxing/library, importados por fichero (el índice del paquete arrastra también los 2d). BarcodeScanner lo carga
// bajo demanda (el service worker lo precachea con el resto para que funcione sin red)
import BinaryBitmap from '@zxing/library/esm/core/BinaryBitmap.js';
import HybridBinarizer from '@zxing/library/esm/core/common/HybridBinarizer.js';
import MultiFormatUPCEANReader from '@zxing/library/esm/core/oned/MultiFormatUPCEANReader.js';
import RGBLuminanceSource from '@zxing/library/esm/core/RGBLuminanceSource.js';

// luma bt.601 con pesos enteros que suman 256
const LUMA_R = 77;
const LUMA_G = 150;
const LUMA_B = 29;
const LUMA_SHIFT = 8;
const RGBA = 4;
// ean-13 (y upc-a dentro), ean-8 y upc-e
const reader = new MultiFormatUPCEANReader();

/** el código de un fotograma (ImageData del canvas); null si no hay ninguno legible */
export function decodeFrame({ data, width, height }: ImageData): string | null {
  const gray = new Uint8ClampedArray(width * height);
  for (let i = 0, p = 0; i < gray.length; i++, p += RGBA) gray[i] = (LUMA_R * data[p]! + LUMA_G * data[p + 1]! + LUMA_B * data[p + 2]!) >> LUMA_SHIFT;
  try {
    return reader.decode(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(gray, width, height)))).getText();
  } catch {
    // NotFoundException, ChecksumException o FormatException: en este fotograma no hay un código legible
    return null;
  }
}
