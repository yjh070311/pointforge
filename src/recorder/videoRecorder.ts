import { Muxer, ArrayBufferTarget } from 'mp4-muxer';
import type { RecordConfig } from '../types/pointcloud';
import { SimpleGifEncoder } from './gifEncoder';

export interface FrameRenderer {
  renderFrameToCanvas: (
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    angleRad: number,
    elevationDeg: number,
    config: RecordConfig
  ) => void;
}

export interface RecordResult {
  blob: Blob;
  ext: string;
  mime: string;
  encoderUsed: string;
  frameCount: number;
}

interface Mp4CodecCandidate {
  webcodecs: string;
  muxerCodec: 'avc' | 'vp9';
  hardwareAcceleration?: HardwareAcceleration;
  avc?: { format: 'avc' };
}

async function getSupportedMp4Configs(
  width: number,
  height: number,
  fps: number
): Promise<{ config: VideoEncoderConfig; muxerCodec: 'avc' | 'vp9' }[]> {
  if (typeof VideoEncoder === 'undefined') return [];
  const bitrate = Math.min(14_000_000, Math.max(3_000_000, width * height * fps * 0.12));

  const candidates: Mp4CodecCandidate[] = [
    { webcodecs: 'avc1.420028', muxerCodec: 'avc', hardwareAcceleration: 'no-preference', avc: { format: 'avc' } },
    { webcodecs: 'avc1.42001f', muxerCodec: 'avc', hardwareAcceleration: 'prefer-software', avc: { format: 'avc' } },
    { webcodecs: 'vp09.00.10.08', muxerCodec: 'vp9', hardwareAcceleration: 'prefer-software' },
    { webcodecs: 'vp09.00.10.08', muxerCodec: 'vp9', hardwareAcceleration: 'no-preference' },
  ];

  const supported: { config: VideoEncoderConfig; muxerCodec: 'avc' | 'vp9' }[] = [];
  for (const c of candidates) {
    const cfg: VideoEncoderConfig = {
      codec: c.webcodecs,
      width,
      height,
      bitrate,
      framerate: fps,
      hardwareAcceleration: c.hardwareAcceleration,
      ...(c.avc ? { avc: c.avc } : {}),
    };
    try {
      const res = await VideoEncoder.isConfigSupported(cfg);
      if (res.supported) {
        supported.push({ config: cfg, muxerCodec: c.muxerCodec });
      }
    } catch {
      // ignore unsupported profile
    }
  }
  return supported;
}

async function tryEncodeMp4WithWebCodecs(
  renderer: FrameRenderer,
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  totalFrames: number,
  config: RecordConfig,
  codecCfg: VideoEncoderConfig,
  muxerCodec: 'avc' | 'vp9',
  onProgress: (ratio: number, label: string) => void,
  signal?: AbortSignal
): Promise<RecordResult> {
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: {
      codec: muxerCodec,
      width,
      height,
    },
    fastStart: 'in-memory',
  });

  let encodeErr: Error | null = null;
  let chunkCount = 0;

  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      chunkCount++;
      muxer.addVideoChunk(chunk, meta);
    },
    error: (err) => {
      encodeErr = err instanceof Error ? err : new Error(String(err));
    },
  });
  encoder.configure(codecCfg);

  const frameDurationUs = Math.round(1_000_000 / config.fps);
  const startTime = performance.now();

  try {
    for (let f = 0; f < totalFrames; f++) {
      if (signal?.aborted) {
        throw new Error('Recording cancelled');
      }
      if (encodeErr) throw encodeErr;

      const angle = (f / totalFrames) * Math.PI * 2 * config.orbitTurns;
      renderer.renderFrameToCanvas(ctx, width, height, angle, config.elevationDeg, config);

      const frame = new VideoFrame(canvas, {
        timestamp: f * frameDurationUs,
        duration: frameDurationUs,
      });
      const keyFrame = f % Math.max(15, Math.round(config.fps)) === 0;
      encoder.encode(frame, { keyFrame });
      frame.close();

      // Backpressure with watchdog: if encoder stalls > 2.5s without producing chunks, abort this codec!
      const waitStart = performance.now();
      while (encoder.encodeQueueSize > 6) {
        if (signal?.aborted) throw new Error('Recording cancelled');
        if (encodeErr) throw encodeErr;
        if (performance.now() - waitStart > 2500) {
          throw new Error(`Encoder ${codecCfg.codec} stalled on backpressure`);
        }
        await new Promise((r) => setTimeout(r, 8));
      }

      if (f >= 8 && chunkCount === 0 && performance.now() - startTime > 2500) {
        throw new Error(`Encoder ${codecCfg.codec} produced 0 chunks`);
      }

      onProgress(
        (f + 1) / totalFrames,
        `WebCodecs ${muxerCodec.toUpperCase()} 编码 ${f + 1}/${totalFrames}`
      );
      await new Promise((r) => setTimeout(r, 0));
    }

    // Flush with timeout protection so broken GPU encoders never hang forever
    await Promise.race([
      encoder.flush(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`Encoder ${codecCfg.codec} flush timeout`)), 4000)
      ),
    ]);

    if (encodeErr) throw encodeErr;
    if (chunkCount === 0) throw new Error(`Encoder ${codecCfg.codec} produced empty stream`);

    muxer.finalize();
    const blob = new Blob([target.buffer], { type: 'video/mp4' });
    return {
      blob,
      ext: '.mp4',
      mime: 'video/mp4',
      encoderUsed: `WebCodecs (${codecCfg.codec}) + mp4-muxer`,
      frameCount: totalFrames,
    };
  } finally {
    try {
      if (encoder.state !== 'closed') encoder.close();
    } catch {
      // already closed
    }
  }
}

/**
 * Deterministic frame-stepping 360° & synchronized split-screen studio recorder.
 * - MP4: Hardware/Software WebCodecs VideoEncoder (H.264 -> VP9-in-MP4 auto-fallback) + mp4-muxer.
 * - WebM: MediaRecorder VP9/VP8 stream (supports true alpha transparency when background === 'transparent').
 * - GIF: Pure local GIF89a LZW encoder.
 */
export async function recordTurntableVideo(
  renderer: FrameRenderer,
  config: RecordConfig,
  onProgress: (ratio: number, label: string) => void,
  signal?: AbortSignal
): Promise<RecordResult> {
  const width = config.width & ~1;
  const height = config.height & ~1;
  const totalFrames = Math.max(12, Math.round(config.fps * config.durationSec));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: config.format === 'gif' });
  if (!ctx) throw new Error('Unable to initialize 2D composite canvas');

  // --- GIF MODE ---
  if (config.format === 'gif') {
    const gifFps = Math.min(config.fps, 20);
    const gifFrames = Math.max(10, Math.round(gifFps * config.durationSec));
    const gif = new SimpleGifEncoder(width, height);
    const delayCs = Math.round(100 / gifFps);

    for (let f = 0; f < gifFrames; f++) {
      if (signal?.aborted) throw new Error('Recording cancelled');
      const angle = (f / gifFrames) * Math.PI * 2 * config.orbitTurns;
      renderer.renderFrameToCanvas(ctx, width, height, angle, config.elevationDeg, config);
      const imgData = ctx.getImageData(0, 0, width, height);
      gif.addFrame(imgData.data, delayCs);
      onProgress((f + 1) / gifFrames, `GIF 编码帧 ${f + 1}/${gifFrames}`);
      if (f % 3 === 0) await new Promise((r) => setTimeout(r, 0));
    }

    return {
      blob: gif.finish(),
      ext: '.gif',
      mime: 'image/gif',
      encoderUsed: 'Local GIF89a LZW',
      frameCount: gifFrames,
    };
  }

  // --- WEBCODECS MP4 MODE (H.264 -> VP9-in-MP4 -> MediaRecorder fallback) ---
  if (config.format === 'mp4' && typeof VideoFrame !== 'undefined') {
    const supported = await getSupportedMp4Configs(width, height, config.fps);
    for (const candidate of supported) {
      if (signal?.aborted) throw new Error('Recording cancelled');
      try {
        return await tryEncodeMp4WithWebCodecs(
          renderer,
          canvas,
          ctx,
          width,
          height,
          totalFrames,
          config,
          candidate.config,
          candidate.muxerCodec,
          onProgress,
          signal
        );
      } catch (err) {
        if (signal?.aborted) throw err;
        onProgress(0, `${candidate.config.codec} 不可用，正在切换备用编码器...`);
      }
    }
  }

  // --- WEBM / FALLBACK MEDIARECORDER MODE (supports alpha transparency in Chrome/Edge VP9) ---
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('Current browser supports neither WebCodecs nor MediaRecorder.');
  }

  const mimeCandidates = [
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  const chosenMime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? 'video/webm';
  const stream = canvas.captureStream(config.fps);
  const chunks: Blob[] = [];
  const recorder = new MediaRecorder(stream, {
    mimeType: chosenMime,
    videoBitsPerSecond: 10_000_000,
  });

  const donePromise = new Promise<Blob>((resolve, reject) => {
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };
    recorder.onerror = () => reject(new Error('MediaRecorder encoding error'));
    recorder.onstop = () => resolve(new Blob(chunks, { type: chosenMime }));
  });

  recorder.start();
  const frameIntervalMs = 1000 / config.fps;

  try {
    for (let f = 0; f < totalFrames; f++) {
      if (signal?.aborted) {
        throw new Error('Recording cancelled');
      }
      const tStart = performance.now();
      const angle = (f / totalFrames) * Math.PI * 2 * config.orbitTurns;
      renderer.renderFrameToCanvas(ctx, width, height, angle, config.elevationDeg, config);
      onProgress((f + 1) / totalFrames, `WebM 录制帧 ${f + 1}/${totalFrames}`);
      const elapsed = performance.now() - tStart;
      await new Promise((r) => setTimeout(r, Math.max(1, frameIntervalMs - elapsed)));
    }
  } catch (err) {
    if (recorder.state !== 'inactive') {
      recorder.stop();
    }
    throw err;
  }

  if (recorder.state !== 'inactive') {
    recorder.stop();
  }
  const blob = await donePromise;
  return {
    blob,
    ext: '.webm',
    mime: chosenMime,
    encoderUsed: `MediaRecorder Fallback (${chosenMime})`,
    frameCount: totalFrames,
  };
}
