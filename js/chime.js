// chime.js - lets the receiver answer back, using sound.
//
// Light carries the file one way. Sound carries three short "words" the other
// way, each made of two or three beeps:
//
//   low, high         "faster"  the camera is catching nearly everything
//   high, low         "slower"  too many flashes are being missed
//   low, middle, high "done"    every file has been checked

export const TONES = [1760, 2349, 3136]; // low, middle, high, in Hz
const WORDS = { faster: [0, 2], slower: [2, 0], done: [0, 1, 2] };
const TONE_SECONDS = 0.2;
const WORD_ENDS_AFTER = 350; // milliseconds of silence

// ---------- The receiver decides what to say ----------

// caught = flashes the camera read, shown = flashes the sender displayed.
export function chooseAdvice(caught, shown) {
  if (shown < 15) return null; // too few to judge
  const share = caught / shown;
  if (share > 0.9) return 'faster';
  if (share < 0.6) return 'slower';
  return null;
}

// ---------- The receiver speaks ----------

let audio;
let busyUntil = 0;
// Browsers only allow sound after a tap, so call this from a click.
export function unlockAudio() {
  audio ??= new AudioContext();
  audio.resume().catch(() => {});
}

export function say(word) {
  if (!audio) return;
  // Leave a gap after the last word, so that two words never run together.
  let t = Math.max(audio.currentTime + 0.05, busyUntil + 0.6);
  for (const tone of WORDS[word]) {
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.frequency.value = TONES[tone];
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(0.5, t + 0.015); // soft edges, no clicks
    gain.gain.setValueAtTime(0.5, t + TONE_SECONDS - 0.02);
    gain.gain.linearRampToValueAtTime(0, t + TONE_SECONDS);
    osc.connect(gain).connect(audio.destination);
    osc.start(t);
    osc.stop(t + TONE_SECONDS);
    t += TONE_SECONDS;
  }
  busyUntil = t;
}

// ---------- The sender listens ----------

// Turns a stream of "which tone do I hear now?" into words.
// `heard` is 0, 1 or 2 for a tone, or -1 for anything else.
export function makeWordDetector() {
  let tones = [];
  let last = -1, count = 0, lastToneAt = 0;
  return (heard, now) => {
    count = heard === last ? count + 1 : 1;
    last = heard;
    if (heard >= 0 && count === 2) { // hear it twice, to ignore stray noises
      if (tones.at(-1) !== heard) tones.push(heard);
    }
    if (heard >= 0) {
      lastToneAt = now;
      return null;
    }
    if (!tones.length || now - lastToneAt < WORD_ENDS_AFTER) return null;
    const said = tones.join();
    tones = [];
    return Object.keys(WORDS).find((word) => WORDS[word].join() === said) ?? null;
  };
}

// Calls onWord('faster' | 'slower' | 'done'). Returns a function that stops listening.
export async function listen(onWord) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  });
  unlockAudio();
  const analyser = audio.createAnalyser();
  analyser.fftSize = 2048;
  analyser.smoothingTimeConstant = 0;
  const source = audio.createMediaStreamSource(stream);
  source.connect(analyser);
  const levels = new Float32Array(analyser.frequencyBinCount);
  const hzPerBin = audio.sampleRate / analyser.fftSize;
  const from = Math.floor(1000 / hzPerBin);
  const to = Math.ceil(4000 / hzPerBin);
  const detect = makeWordDetector();

  const timer = setInterval(() => {
    analyser.getFloatFrequencyData(levels); // loudness of each pitch, in decibels
    let peak = from, total = 0;
    for (let i = from; i <= to; i++) {
      total += levels[i];
      if (levels[i] > levels[peak]) peak = i;
    }
    const average = total / (to - from + 1);
    const clear = levels[peak] > -75 && levels[peak] > average + 20;
    const heard = clear ? TONES.findIndex((hz) => Math.abs(hz - peak * hzPerBin) < 50) : -1;
    const word = detect(heard, performance.now());
    if (word) onWord(word);
  }, 40);

  return () => {
    clearInterval(timer);
    source.disconnect();
    stream.getTracks().forEach((t) => t.stop());
  };
}
