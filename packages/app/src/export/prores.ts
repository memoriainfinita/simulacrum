// SPDX-License-Identifier: GPL-3.0-or-later
// ProRes 422 HQ for the clean video (board T): no browser encodes it, so this
// encoder hands Mediabunny frames encoded by our ffmpeg.wasm core (prores_ks, build/ffmpeg/). Frames go
// to ffmpeg in batches of raw RGBA, at most about 192 MB each; ffmpeg writes
// the bare ProRes frames one after the other, and each one (its size, then
// "icpf") becomes one packet of the MOV that Mediabunny writes.
import { FFmpeg } from '@ffmpeg/ffmpeg';
import { CustomVideoEncoder, EncodedPacket, registerEncoder, type VideoSample } from 'mediabunny';

const BATCH_BYTES = 192 * 1024 * 1024;

let loading: Promise<FFmpeg> | null = null;

/** The encoder, loaded once from the app's own ffmpeg/ (kept by the service worker once used). */
export function loadFfmpeg(): Promise<FFmpeg> {
  loading ??= (async () => {
    const ffmpeg = new FFmpeg();
    const base = new URL('ffmpeg/', document.baseURI).href;
    await ffmpeg.load({ coreURL: `${base}ffmpeg-core.js`, wasmURL: `${base}ffmpeg-core.wasm` });
    return ffmpeg;
  })().catch((e: unknown) => {
    loading = null;
    throw e;
  });
  return loading;
}

/** Splits ffmpeg's bare ProRes output into frames: each starts with its size (big-endian) and "icpf". */
export function splitProresFrames(data: Uint8Array): Uint8Array[] {
  const out: Uint8Array[] = [];
  let at = 0;
  while (at + 8 <= data.length) {
    const size = ((data[at]! << 24) | (data[at + 1]! << 16) | (data[at + 2]! << 8) | data[at + 3]!) >>> 0;
    const tag = String.fromCharCode(data[at + 4]!, data[at + 5]!, data[at + 6]!, data[at + 7]!);
    if (tag !== 'icpf' || size < 8 || at + size > data.length) throw new Error(`not a ProRes frame at byte ${at}`);
    out.push(data.subarray(at, at + size));
    at += size;
  }
  return out;
}

class ProresEncoder extends CustomVideoEncoder {
  private ffmpeg!: FFmpeg;
  private frames: { data: Uint8Array; timestamp: number; duration: number }[] = [];
  private bytes = 0;
  private batch = 0;
  private described = false;

  static override supports(codec: string): boolean {
    return codec === 'prores';
  }

  override async init(): Promise<void> {
    this.ffmpeg = await loadFfmpeg();
  }

  override async encode(sample: VideoSample): Promise<void> {
    const data = new Uint8Array(sample.allocationSize({ format: 'RGBA' }));
    await sample.copyTo(data, { format: 'RGBA' });
    this.frames.push({ data, timestamp: sample.timestamp, duration: sample.duration });
    this.bytes += data.byteLength;
    if (this.bytes >= BATCH_BYTES) await this.run();
  }

  override async flush(): Promise<void> {
    await this.run();
  }

  override close(): void {
    this.frames = [];
  }

  private async run(): Promise<void> {
    if (this.frames.length === 0) return;
    const frames = this.frames;
    this.frames = [];
    this.bytes = 0;
    const { codedWidth: w, codedHeight: h } = this.config as VideoEncoderConfig & { codedWidth?: number; codedHeight?: number };
    const width = w ?? this.config.width;
    const height = h ?? this.config.height;
    const raw = new Uint8Array(frames.reduce((n, f) => n + f.data.byteLength, 0));
    let at = 0;
    for (const f of frames) {
      raw.set(f.data, at);
      at += f.data.byteLength;
    }
    const input = `in-${this.batch}.rgba`;
    const output = `out-${this.batch}.prores`;
    this.batch++;
    await this.ffmpeg.writeFile(input, raw);
    // 422 HQ (profile 3), 10 bits, Apple's vendor tag so editing software takes it as its own.
    // The screen's sRGB goes to BT.709 limited range, and the frames say so: prores_ks writes
    // each frame's own colour tags in its header, so they are set on the frames (setparams).
    const code = await this.ffmpeg.exec([
      '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`, '-i', input,
      '-vf', 'scale=out_color_matrix=bt709:out_range=tv,setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
      '-c:v', 'prores_ks', '-profile:v', '3', '-vendor', 'apl0', '-pix_fmt', 'yuv422p10le',
      '-f', 'rawvideo', output,
    ]);
    await this.ffmpeg.deleteFile(input);
    if (code !== 0) throw new Error(`ffmpeg exited with ${code}`);
    const encoded = (await this.ffmpeg.readFile(output)) as Uint8Array;
    await this.ffmpeg.deleteFile(output);
    const packets = splitProresFrames(encoded);
    if (packets.length !== frames.length) throw new Error(`ffmpeg gave ${packets.length} frames for ${frames.length}`);
    packets.forEach((p, i) => {
      // The first packet tells the muxer what the track is: 'apch' is 422 HQ.
      const meta = this.described
        ? undefined
        : { decoderConfig: { codec: 'apch', codedWidth: width, codedHeight: height, colorSpace: { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false } } satisfies VideoDecoderConfig };
      this.described = true;
      this.onPacket(new EncodedPacket(p.slice(), 'key', frames[i]!.timestamp, frames[i]!.duration), meta);
    });
  }
}

let registered = false;
export function registerProres(): void {
  if (registered) return;
  registerEncoder(ProresEncoder);
  registered = true;
}
