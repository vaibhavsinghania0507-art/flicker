// sender.js - turns files into packets and flashes them as QR codes.
import { $, formatSize, formatTime, countFiles, fileRow, keepAwake } from './util.js';
import { encodePacket, MAX_PAYLOAD } from './packet.js';
import { Encoder } from './fountain.js';
import { packFiles, FLAG_LISTENING } from './bundle.js';
import { listen } from './chime.js';

// version = QR code size (10 is 57x57 squares, 15 is 77x77, 22 is 105x105).
// blockSize = the most file bytes that fit in that size, after our 20 bytes.
const SIZES = {
  small: { version: 10, blockSize: 240, fps: 8 },
  medium: { version: 15, blockSize: 484, fps: 10 },
  large: { version: 22, blockSize: 940, fps: 12 },
};

let files = [];
let job = null; // the transfer on screen now
let stopListening = null;

const showOnly = (id) => ['choose', 'show', 'sent'].forEach((s) => { $(s).hidden = s !== id; });

function showError(message) {
  $('send-error').textContent = message;
  $('send-error').hidden = !message;
}

function drawFileList() {
  $('file-list').replaceChildren(...files.map((f) => fileRow(f.name, formatSize(f.size), 'Remove', () => {
    files = files.filter((other) => other !== f);
    drawFileList();
  })));
  const total = files.reduce((sum, f) => sum + f.size, 0);
  const tooBig = total > MAX_PAYLOAD;
  showError(tooBig ? `These add up to ${formatSize(total)}. The limit is 10 MB, so remove a file.` : '');
  $('start').disabled = !files.length || tooBig;
}

function addFiles(list) {
  files.push(...list);
  drawFileList();
}

async function start() {
  const { version, blockSize, fps } = SIZES[document.querySelector('[name=size]:checked').value];
  $('start').disabled = true;
  $('start').textContent = 'Preparing files';
  try {
    const { payload, flags, session } = await packFiles(files);
    if (payload.length > MAX_PAYLOAD) throw new Error('These files are over the 10 MB limit.');
    job = {
      encoder: new Encoder(payload, blockSize),
      length: payload.length, flags, session, blockSize, version,
      seq: 0, lastFlash: 0, paused: false, times: [],
    };
    $('fps').value = fps;
    begin();
  } catch (err) {
    showError(`Could not read the files. ${err.message}`);
  } finally {
    $('start').textContent = 'Start sending';
    $('start').disabled = !files.length;
  }
}

async function begin() {
  const current = job;
  showOnly('show');
  setPaused(false);
  requestAnimationFrame(tick);
  if (!$('listen').checked || stopListening) return;
  try {
    const stop = await listen(onWord);
    // The user may have left this screen while the browser asked permission.
    if (job === current && !$('show').hidden) stopListening = stop;
    else stop();
  } catch {
    $('send-hint').textContent = 'The microphone is not available, so set the speed and stop by hand.';
  }
}

// The other device answered with sound.
function onWord(word) {
  if (!job || job.paused) return;
  if (word === 'done') {
    finish(true);
    return;
  }
  const slider = $('fps');
  slider.value = Number(slider.value) + (word === 'faster' ? 2 : -2); // stays within 4 to 20
  $('send-hint').textContent = `The other device asked for ${word} flashes.`;
  updateText();
}

function setPaused(paused) {
  job.paused = paused;
  $('pause').textContent = paused ? 'Resume' : 'Pause';
  keepAwake(!paused);
  updateText();
}

function drawCode() {
  const { encoder, flags, session, length, blockSize, version, seq } = job;
  const text = encodePacket({
    flags: stopListening ? flags | FLAG_LISTENING : flags,
    session, length, blockSize, seq, data: encoder.packetData(seq),
  });
  const { modules } = QRCodeCore.create([{ data: text, mode: 'alphanumeric' }], {
    version, errorCorrectionLevel: 'L', maskPattern: 3,
  });

  // Each square of the code covers a whole number of screen pixels, so the
  // edges stay sharp. The 4-square white border is part of the QR standard.
  const canvas = $('code');
  const across = modules.size + 8;
  const ratio = window.devicePixelRatio || 1;
  const scale = Math.max(1, Math.floor((canvas.parentElement.clientWidth * ratio) / across));
  if (canvas.width !== across * scale) {
    canvas.width = canvas.height = across * scale;
    canvas.style.width = canvas.style.height = `${(across * scale) / ratio}px`;
  }
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000';
  for (let y = 0; y < modules.size; y++) {
    for (let x = 0; x < modules.size; x++) {
      if (modules.get(y, x)) ctx.fillRect((x + 4) * scale, (y + 4) * scale, scale, scale);
    }
  }
}

function tick(now) {
  if (!job || $('show').hidden) return;
  // The 4 ms allows for screens that refresh slightly early.
  if (!job.paused && now - job.lastFlash >= 1000 / $('fps').value - 4) {
    job.lastFlash = now;
    drawCode();
    job.seq++;
    job.times.push(now);
    if (job.times.length > 20) job.times.shift();
    updateText();
  }
  requestAnimationFrame(tick);
}

function updateText() {
  const { seq, encoder: { K }, times, blockSize, paused } = job;
  const firstPass = seq < K;
  $('fps-label').textContent = $('fps').value;
  $('send-title').textContent = paused ? 'Paused'
    : firstPass ? `Sending ${countFiles(files.length)}` : 'Filling in missed packets';
  if (seq <= 1 || seq === K) {
    $('send-hint').textContent = firstPass
      ? "Fill the other device's camera square with this code. If it struggles, slow the flashes down."
      : 'Every packet has been shown once. Keep this on screen until the other device says it is done.';
  }
  $('send-bar').value = Math.min(1, seq / K);
  $('send-count').textContent = firstPass ? `${seq} of ${K}` : `${K} + ${seq - K} extra`;
  const perSecond = times.length > 1 ? (1000 * (times.length - 1)) / (times.at(-1) - times[0]) : 0;
  $('send-speed').textContent = perSecond ? `${formatSize(perSecond * blockSize)}/s` : '–';
  $('send-eta').textContent = firstPass ? formatTime((K - seq) / perSecond) : 'Almost done';
}

function endStream() {
  stopListening?.();
  stopListening = null;
  keepAwake(false);
}

function finish(confirmed) {
  if (!job || $('show').hidden) return;
  endStream();
  $('sent-title').textContent = confirmed ? 'Transfer confirmed' : 'Finished sending';
  $('sent-text').textContent = confirmed
    ? `The other device beeped to confirm: it has ${countFiles(files.length)}, checked against the original.`
    : 'If the other device is still missing packets, show the codes again. It keeps what it already has.';
  showOnly('sent');
}

export function openSender() {
  showOnly('choose');
  drawFileList();
}

export function closeSender() {
  endStream();
  job = null;
}

export function setupSender() {
  $('files').onchange = (e) => {
    addFiles(e.target.files);
    e.target.value = ''; // so the same file can be chosen again later
  };
  $('drop').ondragover = (e) => { e.preventDefault(); $('drop').classList.add('over'); };
  $('drop').ondragleave = () => $('drop').classList.remove('over');
  $('drop').ondrop = (e) => {
    e.preventDefault();
    $('drop').classList.remove('over');
    addFiles(e.dataTransfer.files);
  };
  $('start').onclick = start;
  $('pause').onclick = () => setPaused(!job.paused);
  $('fps').oninput = updateText;
  $('finish').onclick = () => finish(false);
  $('send-again').onclick = begin;
  $('send-more').onclick = () => { files = []; closeSender(); openSender(); };
}
