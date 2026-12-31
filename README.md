# Flicker

Flicker sends files between two devices using light. One screen flashes the file as a stream of QR codes, and the other device reads them with its camera. It uses no Wi-Fi, Bluetooth, mobile data or cable.

## Use it

1. Open the app once on both devices while online. It saves itself, so after that it opens in flight mode.
2. On the first device, tap **Send**, add files and tap **Start sending**.
3. On the second device, tap **Receive** and fill the camera square with the flashing code.
4. Save the files when the second device says they are received.

The code flashes several times a second. Do not use it near anyone with photosensitive epilepsy.

## Run it

On your computer:

    python -m http.server 8000

Then open http://localhost:8000. There is nothing to install or build.

Browsers only allow the camera on `https://` or `localhost`, so phones need a hosted copy. On GitHub: push this folder, then choose **Settings > Pages > Deploy from a branch > main > / (root)**.

Tests need Node 20 or newer: `npm test`

## How it works

    files -> one block of bytes -> gzip -> packets -> QR codes ))) camera -> packets -> bytes -> SHA-256 check -> files

| Requirement | How Flicker does it | Code |
| --- | --- | --- |
| Any file type, several files | Joins the files, with a list of names, sizes and hashes | `js/bundle.js` |
| Split into packets | Numbered blocks of 240, 484 or 940 bytes | `js/packet.js` |
| Signal | Animated QR codes, 4 to 20 a second | `js/sender.js`, `js/scanner.js` |
| Progress, speed, time left | Counts only packets that add new information | `js/receiver.js` |
| Integrity | CRC-32 on every packet, SHA-256 on every file | `js/packet.js`, `js/bundle.js` |
| Recover missing packets | Repair packets, solved like linear equations | `js/fountain.js` |
| Retry | Progress is kept when the signal drops; a failed check can be retried | `js/receiver.js` |
| Receiver answers back | Beeps for faster, slower and done; the sender can listen for them | `js/chime.js` |

### Recovering packets without a reply

Light only goes one way, so the receiver cannot ask for packet 17 again. Flicker first shows each of the K blocks once. It then shows repair packets, each made by XOR-ing a random half of the blocks. Each packet is one linear equation, and any K independent equations are enough to find all K blocks. It does not matter which flashes the camera missed. This is a random linear fountain code.

### Light one way, sound the other

Sending files as animated QR codes is a known idea: see [txqr](https://github.com/divan/txqr) and [libcimbar](https://github.com/sz3/libcimbar). They mostly work one way, so the person has to find a speed that suits the camera.

In Flicker the receiver can answer. It measures the share of flashes it caught over the last few seconds. Above 90% it beeps low-high for "faster". Below 60% it beeps high-low for "slower". When every file has passed its check it beeps low-middle-high for "done", and the sender stops. The sender sets a flag in each packet while its microphone is on, so the receiver stays silent when nobody is listening.

### One screen, many receivers

Every camera that can see the screen receives the files at the same time. Each one may miss different flashes, and the same repair packets help them all.

## Limits

- 10 MB per transfer. The largest code size carries about 11 KB/s at best (940 bytes x 12 flashes), so 1 MB takes at least a minute and a half. It suits documents, notes and small photos.
- Leaving the Receive screen drops an unfinished transfer.
- Anyone whose camera can see the screen can receive the files. They are not encrypted.

## Libraries

- [node-qrcode](https://github.com/soldair/node-qrcode) (MIT) draws QR codes
- [zxing-wasm](https://github.com/Sec-ant/zxing-wasm) (MIT), built on [ZXing-C++](https://github.com/zxing-cpp/zxing-cpp) (Apache 2.0), reads them
- [Archivo](https://github.com/Omnibus-Type/Archivo) (SIL Open Font License) is the typeface

The packet format, fountain code, file bundling and chime are written from scratch in `js/`.
