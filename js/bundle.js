// bundle.js - turns several files into one block of bytes, and back again.
//
// Layout before compression:
//   [4 bytes: length of the list] [the list, as JSON] [file 1][file 2]...
// The list holds each file's name, type, size and SHA-256 hash.

export const FLAG_COMPRESSED = 1;
export const FLAG_LISTENING = 2; // the sender's microphone is on, so beeps are useful

export async function sha256(bytes) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
}

export function toHex(bytes) {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// The first 4 bytes of the payload's hash name the transfer.
async function sessionIdOf(payload) {
  return new DataView((await sha256(payload)).buffer).getUint32(0);
}

async function throughStream(bytes, stream) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}

export async function packFiles(files) {
  const contents = [];
  const list = [];
  for (const file of files) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    contents.push(bytes);
    list.push({ name: file.name, type: file.type, size: bytes.length, sha256: toHex(await sha256(bytes)) });
  }
  const listBytes = new TextEncoder().encode(JSON.stringify(list));
  const header = new Uint8Array(4);
  new DataView(header.buffer).setUint32(0, listBytes.length);
  let payload = new Uint8Array(await new Blob([header, listBytes, ...contents]).arrayBuffer());
  let flags = 0;

  // Fewer bytes means fewer flashes. Photos and zips are already compressed,
  // so keep the smaller version.
  if (typeof CompressionStream !== 'undefined') {
    const smaller = await throughStream(payload, new CompressionStream('gzip'));
    if (smaller.length < payload.length) {
      payload = smaller;
      flags = FLAG_COMPRESSED;
    }
  }
  return { payload, flags, session: await sessionIdOf(payload) };
}

// Throws if anything differs from what the sender had.
export async function unpackFiles(payload, flags, session) {
  if ((await sessionIdOf(payload)) !== session) throw new Error('The rebuilt data does not match the original.');
  const bytes = flags & FLAG_COMPRESSED
    ? await throughStream(payload, new DecompressionStream('gzip'))
    : payload;

  const listLength = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0);
  let at = 4 + listLength;
  const list = JSON.parse(new TextDecoder().decode(bytes.subarray(4, at)));
  const files = [];
  for (const item of list) {
    const content = bytes.slice(at, at + item.size);
    at += item.size;
    if (content.length !== item.size || toHex(await sha256(content)) !== item.sha256) {
      throw new Error(`${item.name} does not match the original.`);
    }
    files.push({ ...item, blob: new Blob([content], { type: item.type || 'application/octet-stream' }) });
  }
  return files;
}
