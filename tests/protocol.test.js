// Run with: npm test   (needs Node 20 or newer)
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { crc32, toBase45, fromBase45, encodePacket, decodePacket } from '../js/packet.js';
import { Encoder, Decoder } from '../js/fountain.js';
import { packFiles, unpackFiles } from '../js/bundle.js';

const random = (n) => new Uint8Array(randomBytes(n));

// Pretends to be the camera: loses some packets, starts at `start`.
function transfer(payload, blockSize, { loss = 0, start = 0 } = {}) {
  const enc = new Encoder(payload, blockSize);
  const dec = new Decoder(payload.length, blockSize);
  let received = 0;
  for (let seq = start; !dec.complete; seq++) {
    assert.ok(seq - start < enc.K * 20 + 200, 'took far too long');
    if (Math.random() < loss) continue;
    dec.add(seq, enc.packetData(seq));
    received++;
  }
  return { result: dec.result(), extra: received - enc.K };
}

test('CRC-32 matches the published check value', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});

test('Base45 matches the RFC 9285 example and round-trips', () => {
  assert.equal(toBase45(new TextEncoder().encode('Hello!!')), '%69 VD92EX0');
  for (const n of [0, 1, 2, 3, 500, 501]) {
    const bytes = random(n);
    assert.deepEqual(fromBase45(toBase45(bytes)), bytes);
  }
});

test('a packet round-trips, and one changed character is caught', () => {
  const text = encodePacket({ flags: 1, session: 0xdeadbeef, length: 999, blockSize: 40, seq: 7, data: random(40) });
  assert.equal(decodePacket(text).packet.session, 0xdeadbeef);
  const changed = text.slice(0, 40) + (text[40] === '0' ? '1' : '0') + text.slice(41);
  assert.ok(decodePacket(changed).error);
  assert.equal(decodePacket('https://example.com').error, 'foreign');
});

test('files of many sizes survive with no loss', () => {
  for (const n of [1, 39, 40, 41, 1279, 1280, 1281, 5000]) {
    const p = random(n);
    assert.deepEqual(transfer(p, 40).result, p);
  }
});

test('missing packets are recovered, and only a few extra are needed', () => {
  for (const loss of [0.1, 0.3, 0.6]) {
    const p = random(60_000);
    const { result, extra } = transfer(p, 240, { loss });
    assert.deepEqual(result, p);
    assert.ok(extra <= 20, `needed ${extra} extra packets`);
  }
});

test('the receiver can join late, even after the first pass is over', () => {
  const p = random(30_000);
  assert.deepEqual(transfer(p, 240, { start: 60 }).result, p);
  assert.deepEqual(transfer(p, 240, { start: 100_000 }).result, p);
});

test('several files, an empty file and odd names all arrive intact', async () => {
  const files = [
    new File([random(3000)], 'photo.jpg', { type: 'image/jpeg' }),
    new File([], 'empty.txt'),
    new File(['hello '.repeat(500)], 'नोट्स 📝.txt', { type: 'text/plain' }),
  ];
  const { payload, flags, session } = await packFiles(files);
  const got = await unpackFiles(payload, flags, session);
  assert.deepEqual(got.map((f) => f.name), files.map((f) => f.name));
  for (let i = 0; i < files.length; i++) {
    assert.deepEqual(await got[i].blob.arrayBuffer(), await files[i].arrayBuffer());
  }
});

test('damaged data is rejected', async () => {
  const { payload, flags, session } = await packFiles([new File([random(500)], 'a.bin')]);
  payload[100] ^= 1;
  await assert.rejects(unpackFiles(payload, flags, session));
});
