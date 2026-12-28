// util.js - small helpers shared by both screens.

export const $ = (id) => document.getElementById(id);

export function formatSize(bytes) {
  if (bytes < 1000) return `${bytes} B`;
  if (bytes < 1e6) return `${(bytes / 1000).toFixed(bytes < 10_000 ? 1 : 0)} KB`;
  return `${(bytes / 1e6).toFixed(1)} MB`;
}

export function formatTime(seconds) {
  if (!Number.isFinite(seconds)) return '–';
  const s = Math.max(1, Math.ceil(seconds));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}

export const countFiles = (n) => (n === 1 ? '1 file' : `${n} files`);

// One row of a file list. textContent keeps a strange file name from being
// treated as HTML.
export function fileRow(name, detail, buttonText, onClick) {
  const li = document.createElement('li');
  const text = document.createElement('div');
  text.className = 'name';
  text.textContent = name;
  const small = document.createElement('small');
  small.textContent = detail;
  text.append(small);
  const button = document.createElement('button');
  button.textContent = buttonText;
  button.setAttribute('aria-label', `${buttonText} ${name}`);
  button.onclick = onClick;
  li.append(text, button);
  return li;
}

export function saveBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

// Stops the screen from going to sleep during a transfer.
let lock = null;
let wantAwake = false;
export async function keepAwake(on) {
  wantAwake = on;
  try {
    if (on && !lock) {
      lock = await navigator.wakeLock.request('screen');
      lock.onrelease = () => { lock = null; };
      if (!wantAwake) lock.release();
    } else if (!on) await lock?.release();
  } catch { /* not supported: the user can keep the screen on by touching it */ }
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && wantAwake) keepAwake(true);
});
