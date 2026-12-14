import type { C2CStats, ExportOptions, PointCloudData, ProcessingConfig, RgbdIntrinsics } from '../types/pointcloud';
import type { DecodedDepthImage, DecodedRgbImage } from './parsers/rgbdUnprojector';
import type { WorkerRequest, WorkerResponse } from './worker';

export type ComputeBackendType = 'ts-worker' | 'rust-wasm';

/**
 * Abstraction layer over the point cloud compute backend.
 * Currently runs zero-copy TypedArray pipelines in a dedicated TypeScript Web Worker,
 * with a drop-in adapter slot for the Rust/WASM kernel in `crates/pointforge-core`.
 */
class PointForgeComputeEngine {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<
    number,
    { resolve: (v: WorkerResponse) => void; reject: (err: Error) => void }
  >();

  public readonly backend: ComputeBackendType = 'ts-worker';

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (evt: MessageEvent<WorkerResponse>) => {
        const resp = evt.data;
        const entry = this.pending.get(resp.id);
        if (!entry) return;
        this.pending.delete(resp.id);
        if (resp.ok) entry.resolve(resp);
        else entry.reject(new Error(resp.error));
      };
      this.worker.onerror = (err) => {
        for (const [, p] of this.pending) {
          p.reject(new Error(err.message || 'Worker execution failed'));
        }
        this.pending.clear();
        this.worker?.terminate();
        this.worker = null;
      };
    }
    return this.worker;
  }

  private call(req: WorkerRequest, transfer: Transferable[] = []): Promise<WorkerResponse> {
    const worker = this.ensureWorker();
    return new Promise((resolve, reject) => {
      this.pending.set(req.id, { resolve, reject });
      worker.postMessage(req, transfer);
    });
  }

  /**
   * Clone typed arrays when sending an active cloud to the worker so the live Three.js viewport stays intact!
   */
  private cloneCloudForWorker(cloud: PointCloudData): { cloned: PointCloudData; transfer: Transferable[] } {
    const positions = new Float32Array(cloud.positions);
    const colors = cloud.colors ? new Float32Array(cloud.colors) : undefined;
    const intensities = cloud.intensities ? new Float32Array(cloud.intensities) : undefined;
    const normals = cloud.normals ? new Float32Array(cloud.normals) : undefined;
    const errors = cloud.errors ? new Float32Array(cloud.errors) : undefined;
    const transfer: Transferable[] = [positions.buffer];
    if (colors) transfer.push(colors.buffer);
    if (intensities) transfer.push(intensities.buffer);
    if (normals) transfer.push(normals.buffer);
    if (errors) transfer.push(errors.buffer);
    return {
      cloned: { ...cloud, positions, colors, intensities, normals, errors },
      transfer,
    };
  }

  private clonePositionsForWorker(cloud: PointCloudData): { cloned: PointCloudData; transfer: Transferable[] } {
    const positions = new Float32Array(cloud.positions);
    return {
      cloned: {
        ...cloud,
        positions,
        colors: undefined,
        intensities: undefined,
        normals: undefined,
        errors: undefined,
      },
      transfer: [positions.buffer],
    };
  }

  async parseFile(file: File): Promise<PointCloudData> {
    const buffer = await file.arrayBuffer();
    const id = this.nextId++;
    const resp = await this.call({ id, type: 'parse', buffer, fileName: file.name }, [buffer]);
    if (resp.ok && resp.type === 'cloud') return resp.cloud;
    throw new Error('Unexpected worker response for parse');
  }

  async processCloud(
    cloud: PointCloudData,
    config: ProcessingConfig
  ): Promise<{ cloud: PointCloudData; summary: string; durationMs: number }> {
    const id = this.nextId++;
    const { cloned, transfer } = this.cloneCloudForWorker(cloud);
    const resp = await this.call({ id, type: 'process', cloud: cloned, config }, transfer);
    if (resp.ok && resp.type === 'cloud') {
      return {
        cloud: resp.cloud,
        summary: resp.summary ?? '',
        durationMs: resp.durationMs ?? 0,
      };
    }
    throw new Error('Unexpected worker response for process');
  }

  async unprojectRgbd(params: {
    depthPngBuffer?: ArrayBuffer;
    depthDecoded?: DecodedDepthImage;
    rgbDecoded?: DecodedRgbImage | null;
    intrinsics: RgbdIntrinsics;
    name: string;
  }): Promise<PointCloudData> {
    const id = this.nextId++;
    const transfer: Transferable[] = [];
    if (params.depthPngBuffer) transfer.push(params.depthPngBuffer);
    if (params.depthDecoded) transfer.push(params.depthDecoded.values.buffer);
    if (params.rgbDecoded) transfer.push(params.rgbDecoded.rgba.buffer);

    const resp = await this.call({ id, type: 'unproject-rgbd', ...params }, transfer);
    if (resp.ok && resp.type === 'cloud') return resp.cloud;
    throw new Error('Unexpected worker response for RGB-D unprojection');
  }

  async exportCloud(
    cloud: PointCloudData,
    options: ExportOptions
  ): Promise<{ bytes: Uint8Array; mime: string; ext: string }> {
    const id = this.nextId++;
    const { cloned, transfer } = this.cloneCloudForWorker(cloud);
    const resp = await this.call({ id, type: 'export', cloud: cloned, options }, transfer);
    if (resp.ok && resp.type === 'bytes') {
      return { bytes: resp.bytes, mime: resp.mime, ext: resp.ext };
    }
    throw new Error('Unexpected worker response for export');
  }

  async computeC2CDiff(
    cloudA: PointCloudData,
    cloudB: PointCloudData,
    fThreshold?: number
  ): Promise<{ errors: Float32Array; stats: C2CStats }> {
    const id = this.nextId++;
    const clonedA = this.clonePositionsForWorker(cloudA);
    const clonedB = this.clonePositionsForWorker(cloudB);
    const transfer: Transferable[] = [...clonedA.transfer, ...clonedB.transfer];
    const resp = await this.call(
      { id, type: 'c2c-diff', refA: clonedA.cloned, targetB: clonedB.cloned, fThreshold },
      transfer
    );
    if (resp.ok && resp.type === 'c2c-diff') {
      return { errors: resp.errors, stats: resp.stats };
    }
    throw new Error('Unexpected worker response for C2C diff');
  }

  dispose() {
    this.worker?.terminate();
    this.worker = null;
  }
}

export const computeEngine = new PointForgeComputeEngine();
