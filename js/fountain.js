// fountain.js - recovers missing packets without asking for them.
//
// The problem: light only travels one way, from the sender's screen to the
// receiver's camera. The receiver has no way to say "I missed packet 17".
//
// The solution: first send every block once. After that, send "repair"
// packets. Each repair packet is a random selection of about half the blocks,
// XOR-ed together. Any repair packet can help with any missing block.
//
// Think of each packet as one linear equation, where the unknowns are the
// blocks and "+" is XOR:
//
//     block2                    = 1011...   (normal packet)
//     block0 ^ block2 ^ block5  = 0110...   (repair packet)
//
// With K blocks we need K independent equations. It does not matter WHICH K
// arrive. The receiver solves them with Gaussian elimination.

// Small random generator (mulberry32). Same seed in, same numbers out, so both
// devices can work out a repair packet's selection from its packet number.
function randomWords(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };
}

// Which blocks are inside packet `seq`? The answer is a bitmap: bit i is 1 if
// block i is included. 32 blocks fit in each number of the array.
export function selectionFor(seq, K) {
  const bits = new Uint32Array(Math.ceil(K / 32));
  if (seq < K) {
    bits[seq >>> 5] = 1 << (seq & 31); // normal packet: just one block
    return bits;
  }
  const next = randomWords(seq);
  for (let w = 0; w < bits.length; w++) bits[w] = next();
  if (K % 32) bits[bits.length - 1] &= (1 << (K % 32)) - 1; // no blocks past K
  if (bits.every((w) => w === 0)) bits[0] = 1;
  return bits;
}

function xorInto(target, source) {
  for (let i = 0; i < target.length; i++) target[i] ^= source[i];
}

// Calls fn(i) for every bit that is 1, lowest first. It re-reads the bitmap as
// it goes, so fn may change later bits.
function forEachBit(bits, fn) {
  for (let w = 0; w < bits.length; w++) {
    let done = 0;
    while (true) {
      const left = bits[w] & ~done;
      if (left === 0) break;
      const lowest = left & -left;
      const b = 31 - Math.clz32(lowest);
      done |= lowest | (lowest - 1);
      fn(w * 32 + b);
    }
  }
}

export class Encoder {
  constructor(payload, blockSize) {
    this.blockSize = blockSize;
    this.K = Math.ceil(payload.length / blockSize);
    // Pad the last block with zeros, and view it as 32-bit numbers so that XOR
    // handles four bytes at a time.
    const padded = new Uint8Array(this.K * blockSize);
    padded.set(payload);
    this.words = new Uint32Array(padded.buffer);
    this.wordsPerBlock = blockSize / 4;
  }

  block(i) {
    return this.words.subarray(i * this.wordsPerBlock, (i + 1) * this.wordsPerBlock);
  }

  packetData(seq) {
    const mix = new Uint32Array(this.wordsPerBlock);
    forEachBit(selectionFor(seq, this.K), (i) => xorInto(mix, this.block(i)));
    return new Uint8Array(mix.buffer);
  }
}

export class Decoder {
  constructor(length, blockSize) {
    this.length = length;
    this.K = Math.ceil(length / blockSize);
    this.blockSize = blockSize;
    // rows[i] is an equation whose first unknown is block i.
    // bits === null means the equation is simply "block i = data".
    this.rows = new Array(this.K).fill(null);
    this.solved = 0; // how many independent equations we hold
  }

  get complete() {
    return this.solved === this.K;
  }

  // Returns the row it filled, or -1 if the packet told us nothing new.
  add(seq, bytes) {
    if (this.complete) return -1;
    const data = new Uint32Array(bytes.slice().buffer);

    if (seq < this.K && !this.rows[seq]) {
      this.rows[seq] = { bits: null, data };
      this.solved++;
      return seq;
    }

    // Subtract everything we already know. Whatever is left is new.
    const bits = selectionFor(seq, this.K);
    let first = -1;
    forEachBit(bits, (i) => {
      const row = this.rows[i];
      if (!row) {
        if (first < 0) first = i;
        return;
      }
      if (row.bits) xorInto(bits, row.bits);
      else bits[i >>> 5] &= ~(1 << (i & 31));
      xorInto(data, row.data);
    });
    if (first < 0) return -1;
    this.rows[first] = { bits, data };
    this.solved++;
    return first;
  }

  // Back-substitution: solve from the last block to the first.
  result() {
    if (!this.complete) throw new Error('Packets are still missing');
    const out = new Uint8Array(this.K * this.blockSize);
    for (let i = this.K - 1; i >= 0; i--) {
      const row = this.rows[i];
      if (row.bits) {
        forEachBit(row.bits, (j) => {
          if (j !== i) xorInto(row.data, this.rows[j].data);
        });
        row.bits = null;
      }
      out.set(new Uint8Array(row.data.buffer), i * this.blockSize);
    }
    return out.subarray(0, this.length);
  }
}
