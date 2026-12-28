// Compact, checksummed binary files for the event archive: every field-goal attempt, every
// play-by-play line and every lineup stint. One file per season. A file is
//   [4-byte magic][u32 header length][brotli JSON header][body]
// and the manifest (index.json) pins its SHA-256, so a truncated or edited file fails loudly.
import {
  brotliCompressSync,
  brotliDecompressSync,
  constants as zlibConstants,
} from 'node:zlib';

export class ByteWriter {
  private buffer = Buffer.allocUnsafe(1 << 16);
  private length = 0;
  private reserve(extra: number) {
    if (this.length + extra <= this.buffer.length) return;
    const next = Buffer.allocUnsafe(
      Math.max(this.buffer.length * 2, this.length + extra),
    );
    this.buffer.copy(next, 0, 0, this.length);
    this.buffer = next;
  }
  byte(value: number) {
    this.reserve(1);
    this.buffer[this.length++] = value;
  }
  /** Unsigned LEB128. */
  uint(value: number) {
    if (!Number.isSafeInteger(value) || value < 0)
      throw new Error(`Cannot store ${value} as an unsigned integer.`);
    this.reserve(8);
    let v = value;
    while (v >= 128) {
      this.buffer[this.length++] = (v % 128) + 128;
      v = Math.floor(v / 128);
    }
    this.buffer[this.length++] = v;
  }
  /** Signed integers, zig-zag coded so small negatives stay small. */
  int(value: number) {
    this.uint(value >= 0 ? value * 2 : -value * 2 - 1);
  }
  finish() {
    return Buffer.from(this.buffer.subarray(0, this.length));
  }
}

export class ByteReader {
  private at = 0;
  constructor(private readonly bytes: Uint8Array) {}
  get done() {
    return this.at >= this.bytes.length;
  }
  byte() {
    const value = this.bytes[this.at++];
    if (value === undefined) throw new Error('Event archive record is truncated.');
    return value;
  }
  uint() {
    let value = 0,
      scale = 1;
    for (;;) {
      const b = this.byte();
      value += (b & 127) * scale;
      if (b < 128) return value;
      scale *= 128;
      if (scale > 2 ** 49) throw new Error('Event archive integer is malformed.');
    }
  }
  int() {
    const v = this.uint();
    return v % 2 ? -(v + 1) / 2 : v / 2;
  }
}

export const pack = (bytes: Uint8Array, quality = 11) =>
  brotliCompressSync(bytes, {
    params: {
      [zlibConstants.BROTLI_PARAM_QUALITY]: quality,
      [zlibConstants.BROTLI_PARAM_SIZE_HINT]: bytes.length,
    },
  });
/** Bounded so a corrupt file cannot expand without limit. */
export const unpack = (bytes: Uint8Array, limit = 64 << 20) =>
  brotliDecompressSync(bytes, { maxOutputLength: limit });

const PREFIX = 8;
export function joinFile(
  magic: string,
  header: unknown,
  body: Uint8Array,
  quality?: number,
) {
  const head = pack(Buffer.from(JSON.stringify(header)), quality);
  const prefix = Buffer.alloc(PREFIX);
  prefix.write(magic, 0, 4, 'latin1');
  prefix.writeUInt32LE(head.length, 4);
  return Buffer.concat([prefix, head, body]);
}
export function headerLength(magic: string, prefix: Uint8Array) {
  const view = Buffer.from(prefix.buffer, prefix.byteOffset, prefix.byteLength);
  if (view.length < PREFIX || view.toString('latin1', 0, 4) !== magic)
    throw new Error(`Not a ${magic} event archive file.`);
  return view.readUInt32LE(4);
}
export function splitFile(magic: string, bytes: Uint8Array) {
  const size = headerLength(magic, bytes);
  const start = PREFIX + size;
  if (start > bytes.length) throw new Error('Event archive header is truncated.');
  return {
    header: JSON.parse(
      unpack(bytes.subarray(PREFIX, start)).toString('utf8'),
    ) as unknown,
    body: bytes.subarray(start),
    bodyStart: start,
  };
}
export const HEADER_PREFIX = PREFIX;
