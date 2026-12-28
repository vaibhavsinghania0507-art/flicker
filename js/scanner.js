// scanner.js - runs the camera and reports the text of every new QR code.

const MAX_PICTURE = 1080; // pixels across; more is sharper but slower to read
const WORKERS = 2;

export class Scanner {
  constructor(video, onText) {
    this.video = video;
    this.onText = onText;
    this.facing = 'environment'; // the back camera
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    this.idle = [];
    this.lastText = null;
  }

  async start() {
    this.running = true;
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: this.facing,
        width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 },
      },
    });
    if (!this.running) { // closed while the browser was asking permission
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    this.stream = stream;
    this.video.srcObject = stream;
    await this.video.play();
    if (!this.workers) {
      this.workers = Array.from({ length: WORKERS }, () => {
        const worker = new Worker(new URL('decode-worker.js', import.meta.url));
        worker.onmessage = ({ data: { text, error } }) => {
          this.idle.push(worker);
          if (error) console.error('QR reader:', error);
          // The camera sees each code about three times. Report it once.
          if (this.running && text && text !== this.lastText) {
            this.lastText = text;
            this.onText(text);
          }
        };
        this.idle.push(worker);
        return worker;
      });
    }
    this.look();
  }

  look() {
    if (!this.running) return;
    const { video } = this;
    const again = () => this.look();
    if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(again);
    else requestAnimationFrame(again);

    const side = Math.min(video.videoWidth, video.videoHeight);
    if (!side || !this.idle.length) return; // every worker is busy: skip this picture
    // Cut out the middle square, which is exactly what the user sees.
    const size = Math.min(side, MAX_PICTURE);
    if (this.canvas.width !== size) this.canvas.width = this.canvas.height = size;
    this.ctx.drawImage(video, (video.videoWidth - side) / 2, (video.videoHeight - side) / 2, side, side,
      0, 0, size, size);
    const { data } = this.ctx.getImageData(0, 0, size, size);
    this.idle.pop().postMessage({ pixels: data.buffer, width: size, height: size }, [data.buffer]);
  }

  stop() {
    this.running = false;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.workers?.forEach((w) => w.terminate());
    this.workers = null;
    this.idle = [];
    this.lastText = null;
  }

  async flip() {
    this.stop();
    this.facing = this.facing === 'environment' ? 'user' : 'environment';
    await this.start();
  }
}
