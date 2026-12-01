// SPDX-License-Identifier: GPL-3.0-or-later
// A ZIP archive written and read with what the browser has: CRC-32 here,
// deflate through CompressionStream. Media go stored, as they are (already
// compressed, and a video is never held whole in memory: the archive is a Blob
// made of the files themselves). Sizes and offsets past 4 GiB go in ZIP64
// fields; names are UTF-8 (bit 11).

const TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export class Crc32 {
  private c = 0xffffffff;
  update(data: Uint8Array): this {
    let c = this.c;
    for (let i = 0; i < data.length; i++) c = TABLE[(c ^ data[i]!) & 0xff]! ^ (c >>> 8);
    this.c = c;
    return this;
  }
  value(): number {
    return (this.c ^ 0xffffffff) >>> 0;
  }
}

async function crcOf(blob: Blob): Promise<number> {
  const crc = new Crc32();
  const reader = blob.stream().getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return crc.value();
    crc.update(value);
  }
}

const deflate = (blob: Blob) => new Response(blob.stream().pipeThrough(new CompressionStream('deflate-raw'))).blob();
const inflate = (blob: Blob) => new Response(blob.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();

export class ZipError extends Error {
  readonly code: 'notZip' | 'unsupported' | 'corrupt' | 'crc' | 'badPath';
  constructor(code: ZipError['code'], detail = '') {
    super(detail ? `${code}: ${detail}` : code);
    this.code = code;
  }
}

/** A name that stays inside the archive's folder once unpacked. */
export function safePath(path: string): boolean {
  if (path === '' || path.startsWith('/') || path.includes('\\') || path.includes('\0') || /^[a-zA-Z]:/.test(path)) return false;
  return path.split('/').every((part, i, all) => part !== '..' && part !== '.' && (part !== '' || i === all.length - 1));
}

export interface ZipInput {
  path: string;
  data: Blob;
  /** Deflate it (text); otherwise stored as it is (media). */
  compress: boolean;
  /** Last change, ms since the epoch. */
  modified?: number;
}

export interface ZipOptions {
  /** Sizes and offsets from this one on go in ZIP64 fields. Only the tests lower it. */
  zip64At?: number;
  /** Entry counts from this one on, likewise. */
  zip64Entries?: number;
}

const U32 = 0xffffffff;
const U16 = 0xffff;

class Bytes {
  private readonly buf: Uint8Array;
  private readonly view: DataView;
  private at = 0;
  constructor(size: number) {
    this.buf = new Uint8Array(size);
    this.view = new DataView(this.buf.buffer);
  }
  u16(x: number) {
    this.view.setUint16(this.at, x, true);
    this.at += 2;
    return this;
  }
  u32(x: number) {
    this.view.setUint32(this.at, x >>> 0, true);
    this.at += 4;
    return this;
  }
  u64(x: number) {
    this.view.setBigUint64(this.at, BigInt(x), true);
    this.at += 8;
    return this;
  }
  bytes(b: Uint8Array) {
    this.buf.set(b, this.at);
    this.at += b.length;
    return this;
  }
  get out(): Uint8Array<ArrayBuffer> {
    return this.buf as Uint8Array<ArrayBuffer>;
  }
}

function dosTime(ms: number): { time: number; date: number } {
  const d = new Date(ms);
  const year = Math.min(Math.max(d.getFullYear(), 1980), 2107);
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

/** The archive, as a Blob whose stored parts are the given Blobs themselves. */
export async function writeZip(inputs: readonly ZipInput[], options: ZipOptions = {}): Promise<Blob> {
  const big = options.zip64At ?? U32;
  const many = options.zip64Entries ?? U16;
  const enc = new TextEncoder();
  const parts: BlobPart[] = [];
  const central: Uint8Array<ArrayBuffer>[] = [];
  const seen = new Set<string>();
  let offset = 0;
  for (const input of inputs) {
    if (!safePath(input.path) || input.path.endsWith('/')) throw new ZipError('badPath', input.path);
    if (seen.has(input.path)) throw new ZipError('badPath', `twice: ${input.path}`);
    seen.add(input.path);
    const name = enc.encode(input.path);
    const crc = await crcOf(input.data);
    const data = input.compress ? await deflate(input.data) : input.data;
    const usize = input.data.size;
    const csize = data.size;
    const method = input.compress ? 8 : 0;
    const { time, date } = dosTime(input.modified ?? Date.now());
    const sizes64 = usize >= big || csize >= big;
    const local = new Bytes(30 + name.length + (sizes64 ? 20 : 0))
      .u32(0x04034b50)
      .u16(sizes64 ? 45 : 20)
      .u16(0x0800)
      .u16(method)
      .u16(time)
      .u16(date)
      .u32(crc)
      .u32(sizes64 ? U32 : csize)
      .u32(sizes64 ? U32 : usize)
      .u16(name.length)
      .u16(sizes64 ? 20 : 0)
      .bytes(name);
    if (sizes64) local.u16(0x0001).u16(16).u64(usize).u64(csize);
    // Central: a ZIP64 field for each value that does not fit, in this order.
    const extra: number[] = [];
    if (usize >= big) extra.push(usize);
    if (csize >= big) extra.push(csize);
    if (offset >= big) extra.push(offset);
    const zip64 = extra.length > 0;
    const head = new Bytes(46 + name.length + (zip64 ? 4 + extra.length * 8 : 0))
      .u32(0x02014b50)
      .u16(zip64 || sizes64 ? 45 : 20)
      .u16(zip64 || sizes64 ? 45 : 20)
      .u16(0x0800)
      .u16(method)
      .u16(time)
      .u16(date)
      .u32(crc)
      .u32(csize >= big ? U32 : csize)
      .u32(usize >= big ? U32 : usize)
      .u16(name.length)
      .u16(zip64 ? 4 + extra.length * 8 : 0)
      .u16(0)
      .u16(0)
      .u16(0)
      .u32(0)
      .u32(offset >= big ? U32 : offset)
      .bytes(name);
    if (zip64) {
      head.u16(0x0001).u16(extra.length * 8);
      for (const x of extra) head.u64(x);
    }
    parts.push(local.out, data);
    central.push(head.out);
    offset += local.out.length + csize;
  }
  const cdOffset = offset;
  const cdSize = central.reduce((n, c) => n + c.length, 0);
  parts.push(...central);
  const count = central.length;
  if (count >= many || cdSize >= big || cdOffset >= big) {
    const record = cdOffset + cdSize;
    parts.push(
      new Bytes(56).u32(0x06064b50).u64(44).u16(45).u16(45).u32(0).u32(0).u64(count).u64(count).u64(cdSize).u64(cdOffset).out,
      new Bytes(20).u32(0x07064b50).u32(0).u64(record).u32(1).out,
    );
  }
  parts.push(
    new Bytes(22)
      .u32(0x06054b50)
      .u16(0)
      .u16(0)
      .u16(count >= many ? U16 : count)
      .u16(count >= many ? U16 : count)
      .u32(cdSize >= big ? U32 : cdSize)
      .u32(cdOffset >= big ? U32 : cdOffset)
      .u16(0).out,
  );
  return new Blob(parts, { type: 'application/zip' });
}

export interface ZipEntry {
  path: string;
  size: number;
  compressedSize: number;
  modified: number;
  /** The bytes, inflated if they were deflated, after checking their size and CRC. */
  read(): Promise<Blob>;
}

const view = async (blob: Blob, at: number, length: number) => {
  if (at < 0 || at + length > blob.size) throw new ZipError('corrupt', 'out of bounds');
  return new DataView(await blob.slice(at, at + length).arrayBuffer());
};

/** The entries of an archive, from its central directory. Folders are left out. */
export async function readZip(blob: Blob): Promise<ZipEntry[]> {
  if (blob.size < 22) throw new ZipError('notZip');
  const tailStart = Math.max(0, blob.size - (22 + U16));
  const tail = await view(blob, tailStart, blob.size - tailStart);
  let eocd = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) {
    if (tail.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new ZipError('notZip');
  if (tail.getUint16(eocd + 4, true) !== 0 || tail.getUint16(eocd + 6, true) !== 0) throw new ZipError('unsupported', 'split archive');
  let count = tail.getUint16(eocd + 10, true);
  let cdSize = tail.getUint32(eocd + 12, true);
  let cdOffset = tail.getUint32(eocd + 16, true);
  const eocdAt = tailStart + eocd;
  if (eocdAt >= 20) {
    const loc = await view(blob, eocdAt - 20, 20);
    if (loc.getUint32(0, true) === 0x07064b50) {
      const recordAt = Number(loc.getBigUint64(8, true));
      const rec = await view(blob, recordAt, 56);
      if (rec.getUint32(0, true) !== 0x06064b50) throw new ZipError('corrupt', 'zip64 record');
      count = Number(rec.getBigUint64(32, true));
      cdSize = Number(rec.getBigUint64(40, true));
      cdOffset = Number(rec.getBigUint64(48, true));
    }
  }
  const cd = await view(blob, cdOffset, cdSize);
  const dec = new TextDecoder('utf-8', { fatal: false });
  const entries: ZipEntry[] = [];
  const seen = new Set<string>();
  let p = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > cd.byteLength || cd.getUint32(p, true) !== 0x02014b50) throw new ZipError('corrupt', 'central directory');
    const flags = cd.getUint16(p + 8, true);
    const method = cd.getUint16(p + 10, true);
    const time = cd.getUint16(p + 12, true);
    const date = cd.getUint16(p + 14, true);
    const crc = cd.getUint32(p + 16, true);
    let csize = cd.getUint32(p + 20, true);
    let usize = cd.getUint32(p + 24, true);
    const nameLen = cd.getUint16(p + 28, true);
    const extraLen = cd.getUint16(p + 30, true);
    const commentLen = cd.getUint16(p + 32, true);
    let offset = cd.getUint32(p + 42, true);
    if (p + 46 + nameLen + extraLen + commentLen > cd.byteLength) throw new ZipError('corrupt', 'central directory');
    const path = dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nameLen));
    let e = p + 46 + nameLen;
    const end = e + extraLen;
    while (e + 4 <= end) {
      const id = cd.getUint16(e, true);
      const len = cd.getUint16(e + 2, true);
      if (id === 0x0001) {
        let f = e + 4;
        const next = () => {
          if (f + 8 > e + 4 + len) throw new ZipError('corrupt', 'zip64 field');
          const x = Number(cd.getBigUint64(f, true));
          f += 8;
          return x;
        };
        if (usize === U32) usize = next();
        if (csize === U32) csize = next();
        if (offset === U32) offset = next();
      }
      e += 4 + len;
    }
    p = end + commentLen;
    if (path.endsWith('/')) continue;
    if (!safePath(path)) throw new ZipError('badPath', path);
    if (seen.has(path)) throw new ZipError('corrupt', `twice: ${path}`);
    seen.add(path);
    if (flags & 0x0001) throw new ZipError('unsupported', 'encrypted');
    if (method !== 0 && method !== 8) throw new ZipError('unsupported', `method ${method}`);
    const modified = new Date(1980 + (date >> 9), ((date >> 5) & 15) - 1, date & 31, time >> 11, (time >> 5) & 63, (time & 31) * 2).getTime();
    entries.push({
      path,
      size: usize,
      compressedSize: csize,
      modified,
      async read() {
        const local = await view(blob, offset, 30);
        if (local.getUint32(0, true) !== 0x04034b50) throw new ZipError('corrupt', `local header: ${path}`);
        const start = offset + 30 + local.getUint16(26, true) + local.getUint16(28, true);
        if (start + csize > blob.size) throw new ZipError('corrupt', `cut short: ${path}`);
        const raw = blob.slice(start, start + csize);
        let data: Blob;
        try {
          data = method === 8 ? await inflate(raw) : raw;
        } catch {
          throw new ZipError('corrupt', `deflate: ${path}`);
        }
        if (data.size !== usize || (await crcOf(data)) !== crc) throw new ZipError('crc', path);
        return data;
      },
    });
  }
  return entries;
}
