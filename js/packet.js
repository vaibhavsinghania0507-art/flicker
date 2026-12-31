// packet.js - what one QR code contains.
//
// A packet is a small box of bytes:
//
//   offset  size  field
//   0       1     magic number (so we ignore QR codes that are not ours)
//   1       1     flags        (1 = compressed, 2 = the sender is listening)
//   2       4     session id   (which transfer this packet belongs to)
//   6       4     payload length in bytes
//   10      2     block size in bytes
//   12      4     packet number
//   16      n     data
//   16+n    4     CRC-32 checksum of everything above
//
// Every packet describes the whole transfer, so the receiver can start
// watching at any moment and still know what it is looking at.

export const MAGIC = 0xf1;
export const OVERHEAD = 20; // 16 header bytes + 4 checksum bytes
export const MAX_PAYLOAD = 10 * 1024 * 1024;

// ---------- CRC-32: a fingerprint that changes if any bit is damaged ----------

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  CRC_TABLE[n] = c;
}

export function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// ---------- Base45: bytes <-> text that QR codes store efficiently ----------
// QR "alphanumeric mode" allows exactly these 45 characters. Two bytes
// (0..65535) fit in three characters (45^3 = 91125), so little is wasted.

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
const VALUE_OF = new Map([...ALPHABET].map((ch, i) => [ch, i]));

export function toBase45(bytes) {
  let out = '';
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    const n = bytes[i] * 256 + bytes[i + 1];
    out += ALPHABET[n % 45] + ALPHABET[Math.floor(n / 45) % 45] + ALPHABET[Math.floor(n / 2025)];
  }
  if (bytes.length % 2) {
    const n = bytes[bytes.length - 1];
    out += ALPHABET[n % 45] + ALPHABET[Math.floor(n / 45)];
  }
  return out;
}

export function fromBase45(text) {
  if (text.length % 3 === 1) return null;
  const out = new Uint8Array(Math.floor(text.length / 3) * 2 + (text.length % 3 ? 1 : 0));
  let o = 0;
  for (let i = 0; i < text.length; i += 3) {
    const a = VALUE_OF.get(text[i]);
    const b = VALUE_OF.get(text[i + 1]);
    if (a === undefined || b === undefined) return null;
    if (i + 2 < text.length) {
      const c = VALUE_OF.get(text[i + 2]);
      const n = a + b * 45 + c * 2025;
      if (c === undefined || n > 0xffff) return null;
      out[o++] = n >> 8;
      out[o++] = n & 0xff;
    } else {
      const n = a + b * 45;
      if (n > 0xff) return null;
      out[o++] = n;
    }
  }
  return out;
}

// ---------- Build and read packets ----------

export function encodePacket({ flags, session, length, blockSize, seq, data }) {
  const bytes = new Uint8Array(OVERHEAD + blockSize);
  const view = new DataView(bytes.buffer);
  view.setUint8(0, MAGIC);
  view.setUint8(1, flags);
  view.setUint32(2, session);
  view.setUint32(6, length);
  view.setUint16(10, blockSize);
  view.setUint32(12, seq);
  bytes.set(data, 16);
  view.setUint32(16 + blockSize, crc32(bytes.subarray(0, 16 + blockSize)));
  return toBase45(bytes);
}

// Returns { packet } when valid, or { error: 'foreign' | 'corrupt' }.
export function decodePacket(text) {
  const bytes = fromBase45(text);
  if (!bytes || bytes.length <= OVERHEAD || bytes[0] !== MAGIC) return { error: 'foreign' };
  const view = new DataView(bytes.buffer);
  const end = bytes.length - 4;
  if (view.getUint32(end) !== crc32(bytes.subarray(0, end))) return { error: 'corrupt' };
  const packet = {
    flags: view.getUint8(1),
    session: view.getUint32(2),
    length: view.getUint32(6),
    blockSize: view.getUint16(10),
    seq: view.getUint32(12),
    data: bytes.slice(16, end),
  };
  const sane = packet.blockSize === packet.data.length && packet.blockSize % 4 === 0
    && packet.length > 0 && packet.length <= MAX_PAYLOAD;
  return sane ? { packet } : { error: 'corrupt' };
}
