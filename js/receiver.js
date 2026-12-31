// receiver.js - collects packets from the camera and rebuilds the files.
import { $, formatSize, formatTime, countFiles, fileRow, keepAwake, saveBlob } from './util.js';
import { decodePacket } from './packet.js';
import { Decoder } from './fountain.js';
import { unpackFiles, FLAG_LISTENING } from './bundle.js';
import { Scanner } from './scanner.js';
import { say, chooseAdvice } from './chime.js';

const SIGNAL_LOST_MS = 3000;
const GIVE_UP_MS = 25_000;
const ADVICE_EVERY_MS = 2500;

let scanner;
let timer;
let transfer = null; // everything about the transfer being received
let otherCount = 0; // packets in a row from a different transfer
let state = 'off'; // off, looking, receiving, lost, stalled, checking, failed, blocked, done

function newTransfer(p) {
  return {
    ...p,
    key: keyOf(p),
    decoder: new Decoder(p.length, p.blockSize),
    seen: new Set(), firstSeq: p.seq, lastSeq: p.seq,
    damaged: 0, useful: [], startedAt: performance.now(), lastAt: performance.now(),
    recent: [], adviceAt: performance.now(), // for telling the sender to speed up or slow down
    direct: new Set(), // rows filled by a normal packet, for the packet map
  };
}
const keyOf = (p) => [p.session, p.length, p.blockSize].join();

function onCode(text) {
  if (state === 'checking' || state === 'done' || state === 'failed') return;
  const { packet, error } = decodePacket(text);
  if (error === 'corrupt' && transfer) transfer.damaged++;
  if (error) return;

  if (!transfer) transfer = newTransfer(packet);
  else if (transfer.key !== keyOf(packet)) {
    // The camera has moved to another transfer. Switch only when it is clearly
    // not a passing glance, because switching drops the old progress.
    if (++otherCount < 5) return;
    transfer = newTransfer(packet);
  }
  otherCount = 0;

  const now = performance.now();
  transfer.lastAt = now;
  if (state !== 'receiving') setState('receiving');
  if (transfer.seen.has(packet.seq)) return;
  transfer.seen.add(packet.seq);
  transfer.firstSeq = Math.min(transfer.firstSeq, packet.seq);
  transfer.lastSeq = Math.max(transfer.lastSeq, packet.seq);

  advise(packet, now);

  const row = transfer.decoder.add(packet.seq, packet.data);
  if (row >= 0) {
    transfer.useful.push(now);
    if (packet.seq < transfer.decoder.K) transfer.direct.add(row);
  }
  if (transfer.decoder.complete) check();
}

// Works out what share of the recent flashes the camera caught, and beeps if the
// sender should change speed. Packet numbers go up by one each flash, so gaps in
// the numbers are flashes we missed.
function advise(packet, now) {
  const { recent } = transfer;
  recent.push(packet.seq);
  if (now - transfer.adviceAt < ADVICE_EVERY_MS) return;
  const shown = Math.max(...recent) - Math.min(...recent) + 1;
  const advice = chooseAdvice(recent.length, shown);
  if (advice && packet.flags & FLAG_LISTENING) say(advice);
  transfer.recent = [];
  transfer.adviceAt = now;
}

async function check() {
  setState('checking');
  const current = transfer;
  await new Promise((r) => setTimeout(r, 50)); // let the screen update first
  try {
    const files = await unpackFiles(current.decoder.result(), current.flags, current.session);
    if (transfer === current && state === 'checking') showResults(files, current);
  } catch (err) {
    console.error(err);
    if (transfer === current && state === 'checking') setState('failed');
  }
}

function showResults(files, { startedAt, seen, decoder }) {
  setState('done');
  closeCamera();
  say('done');
  say('done'); // twice, in case a noise hides the first one
  navigator.vibrate?.(200);
  const total = files.reduce((sum, f) => sum + f.size, 0);
  $('done-title').textContent = `${countFiles(files.length)} received`;
  $('done-text').textContent = `${formatSize(total)} in ${formatTime((performance.now() - startedAt) / 1000)}, `
    + `from ${seen.size} packets (${decoder.K} needed). Each file's SHA-256 hash matches the original.`;
  $('results').replaceChildren(...files.map((f) => fileRow(
    f.name, `${formatSize(f.size)}, matches the original`, 'Save', () => saveBlob(f.blob, f.name),
  )));
  $('save-all').hidden = files.length < 2;
  $('save-all').onclick = async () => {
    for (const f of files) {
      saveBlob(f.blob, f.name);
      await new Promise((r) => setTimeout(r, 400)); // browsers drop downloads that start together
    }
  };
  $('scan').hidden = true;
  $('done').hidden = false;
}

function setState(next, message) {
  state = next;
  const missing = transfer ? transfer.decoder.K - transfer.decoder.solved : 0;
  const [title, hint] = {
    off: ['', ''],
    looking: ['Looking for a code', 'Point this camera at the flashing code so that it fills the square.'],
    receiving: ['Receiving', 'Hold steady, and keep the whole code inside the square.'],
    lost: ['Signal lost', 'Point back at the code. The packets you have are kept.'],
    stalled: ['Transfer incomplete', `${missing} packets are still missing. Point back at the code to carry on from here, or start over.`],
    checking: ['Checking the files', 'Comparing them with the original.'],
    failed: ['Transfer failed', 'The rebuilt files do not match the original, so they were thrown away. Keep the code on screen and try again.'],
    blocked: ['No camera', message],
    done: ['', ''],
  }[next];
  $('recv-title').textContent = title;
  $('recv-hint').textContent = hint;
  $('retry').hidden = next !== 'failed' && next !== 'blocked';
  $('reset').hidden = !['receiving', 'lost', 'stalled'].includes(next);
  $('recv-progress').hidden = !transfer;
  if (transfer) drawProgress();
}

function drawProgress() {
  const now = performance.now();
  const { decoder, blockSize, seen, damaged, firstSeq, lastSeq } = transfer;
  const { K, solved } = decoder;

  // Speed over the last 4 seconds, counting only packets that taught us something.
  transfer.useful = transfer.useful.filter((t) => now - t < 4000);
  const seconds = Math.min(4, Math.max(0.5, (now - transfer.startedAt) / 1000));
  const perSecond = transfer.useful.length / seconds;

  $('recv-bar').value = solved / K;
  if (state === 'receiving') $('recv-title').textContent = `Receiving ${Math.floor((100 * solved) / K)}%`;
  $('recv-count').textContent = `${solved} of ${K}`;
  $('recv-speed').textContent = `${formatSize(Math.round(perSecond * blockSize))}/s`;
  $('recv-eta').textContent = state === 'receiving' && perSecond ? formatTime((K - solved) / perSecond) : '–';
  $('recv-missed').textContent = lastSeq - firstSeq + 1 - seen.size;
  $('recv-bad').textContent = damaged;
  drawMap();
}

// One cell per packet: outlined = missing, solid = received, blue = recovered
// from repair packets. Big files share a cell between several packets.
function drawMap() {
  const canvas = $('map');
  const width = canvas.clientWidth;
  if (!width) return;
  const { decoder: { K, rows }, direct } = transfer;
  const cells = Math.min(K, 480);
  const perRow = Math.min(cells, Math.max(20, Math.floor(width / 13)));
  const size = Math.min(width / perRow, 26);
  const ratio = window.devicePixelRatio || 1;
  const height = Math.ceil(cells / perRow) * size;
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  canvas.style.height = `${height}px`;
  const ctx = canvas.getContext('2d');
  ctx.scale(ratio, ratio);
  for (let c = 0; c < cells; c++) {
    const from = Math.floor((c * K) / cells);
    const to = Math.floor(((c + 1) * K) / cells);
    let have = 0, repaired = 0;
    for (let i = from; i < to; i++) {
      if (rows[i]) have++;
      if (rows[i] && !direct.has(i)) repaired++;
    }
    const x = (c % perRow) * size + 1;
    const y = Math.floor(c / perRow) * size + 1;
    ctx.globalAlpha = 1;
    ctx.strokeStyle = 'rgba(10, 18, 48, .35)';
    ctx.strokeRect(x + 0.5, y + 0.5, size - 3, size - 3);
    ctx.globalAlpha = have / (to - from);
    ctx.fillStyle = repaired ? '#0a3fb4' : '#0a1230';
    ctx.fillRect(x, y, size - 2, size - 2);
  }
}

// Runs four times a second: refreshes the numbers and notices a lost signal.
function everyMoment() {
  if (!['receiving', 'lost', 'stalled'].includes(state)) return;
  const quiet = performance.now() - transfer.lastAt;
  if (quiet > GIVE_UP_MS) {
    if (state !== 'stalled') setState('stalled');
  } else if (quiet > SIGNAL_LOST_MS) {
    if (state !== 'lost') setState('lost');
  }
  drawProgress();
}

function cameraMessage(err) {
  if (!navigator.mediaDevices) return 'Browsers only allow the camera on https:// addresses or localhost. Open the app from one of those.';
  if (err.name === 'NotAllowedError') return "Allow camera access for this page in your browser's settings, then try again.";
  if (err.name === 'NotFoundError') return 'This device has no camera. Receive on a phone or laptop that has one.';
  return 'The camera did not start. Close other apps that use it, then try again.';
}

async function openCamera(action = () => scanner.start()) {
  setState(transfer ? 'lost' : 'looking');
  try {
    await action();
    if (state === 'off') return;
    keepAwake(true);
    const cameras = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
    $('flip').hidden = cameras.length < 2;
  } catch (err) {
    console.error(err);
    if (state !== 'off') setState('blocked', cameraMessage(err));
  }
}

function closeCamera() {
  clearInterval(timer);
  scanner.stop();
  keepAwake(false);
}

export function openReceiver() {
  transfer = null;
  otherCount = 0;
  $('scan').hidden = false;
  $('done').hidden = true;
  clearInterval(timer);
  timer = setInterval(everyMoment, 250);
  openCamera();
}

export function closeReceiver() {
  setState('off');
  closeCamera();
  transfer = null;
}

export function setupReceiver() {
  scanner = new Scanner($('video'), onCode);
  const startOver = () => {
    transfer = null;
    setState('looking');
  };
  $('retry').onclick = () => (state === 'blocked' ? openCamera() : startOver());
  $('reset').onclick = startOver;
  $('flip').onclick = () => openCamera(() => scanner.flip());
  $('receive-more').onclick = openReceiver;
}
