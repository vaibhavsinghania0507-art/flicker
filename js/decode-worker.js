// decode-worker.js - finds the QR code in a camera picture.
// A worker runs on another CPU core, so reading codes never freezes the screen.
importScripts('../lib/zxing-reader.js');

// Load the decoder from our own files, not from the internet.
ZXingWASM.prepareZXingModule({
  overrides: { locateFile: () => new URL('../lib/zxing_reader.wasm', self.location.href).href },
});

const OPTIONS = {
  formats: ['QRCode'], maxNumberOfSymbols: 1,
  tryHarder: true, tryInvert: false, tryDownscale: false,
};

onmessage = async ({ data: { pixels, width, height } }) => {
  let text = null;
  let error = null;
  try {
    const found = await ZXingWASM.readBarcodes({ data: new Uint8ClampedArray(pixels), width, height }, OPTIONS);
    text = found[0]?.text || null;
  } catch (err) {
    error = String(err);
  }
  postMessage({ text, error });
};
