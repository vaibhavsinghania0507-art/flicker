// chime.js - a sound that travels back the other way.
//
// Light carries the file. When the receiver has checked every file, it plays
// three rising tones, twice. If the sender is listening, it knows it can stop.

const TONES = [1760, 2349, 3136]; // Hz
const TONE_SECONDS = 0.2;

let audio;
// Browsers only allow sound after a tap, so call this from a click.
export function unlockAudio() {
  audio ??= new AudioContext();
  audio.resume().catch(() => {});
}

export function playChime() {
  if (!audio) return;
  let t = audio.currentTime + 0.05;
  for (const hz of [...TONES, 0, ...TONES]) {
    if (hz) {
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.frequency.value = hz;
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(0.5, t + 0.015); // soft edges, no clicks
      gain.gain.setValueAtTime(0.5, t + TONE_SECONDS - 0.02);
      gain.gain.linearRampToValueAtTime(0, t + TONE_SECONDS);
      osc.connect(gain).connect(audio.destination);
      osc.start(t);
      osc.stop(t + TONE_SECONDS);
    }
    t += TONE_SECONDS;
  }
}

// Watches a list of heard tones and says when the three came in order.
// `heard` is 0, 1 or 2 for a tone, or -1 for anything else.
export function makeChimeDetector() {
  let step = 0, count = 0, lastProgress = 0;
  return (heard, now) => {
    if (step > 0 && now - lastProgress > 600) step = count = 0; // too slow
    if (heard !== step) {
      count = 0;
      return false;
    }
    count++;
    lastProgress = now;
    if (count < 2) return false; // hear it twice, to ignore stray noises
    step++;
    count = 0;
    if (step < TONES.length) return false;
    step = 0;
    return true;
  };
}

// Returns a function that stops listening.
export async function listenForChime(onChime) {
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
  const detect = makeChimeDetector();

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
    if (detect(heard, performance.now())) onChime();
  }, 40);

  return () => {
    clearInterval(timer);
    source.disconnect();
    stream.getTracks().forEach((t) => t.stop());
  };
}
