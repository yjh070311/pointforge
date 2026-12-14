/// <reference lib="webworker" />

import type { C2CStats, ExportOptions, PointCloudData, ProcessingConfig, RgbdIntrinsics } from '../types/pointcloud';
import { parsePointCloudBuffer } from './parsers';
import { decodeDepthPngBuffer, unprojectRgbdToPointCloud, type DecodedDepthImage, type DecodedRgbImage } from './parsers/rgbdUnprojector';
import { runProcessingPipeline } from './algorithms/transforms';
import { computeCloudToCloudDiff } from './algorithms/cloudDiff';
import { exportGLB } from './exporters/glbExporter';
import { exportPLY } from './exporters/plyExporter';
import { exportPCD } from './exporters/pcdExporter';

export type WorkerRequest =
  | { id: number; type: 'parse'; buffer: ArrayBuffer; fileName: string }
  | { id: number; type: 'process'; cloud: PointCloudData; config: ProcessingConfig }
  | {
      id: number;
      type: 'unproject-rgbd';
      depthPngBuffer?: ArrayBuffer;
      depthDecoded?: DecodedDepthImage;
      rgbDecoded?: DecodedRgbImage | null;
      intrinsics: RgbdIntrinsics;
      name: string;
    }
  | { id: number; type: 'export'; cloud: PointCloudData; options: ExportOptions }
  | { id: number; type: 'c2c-diff'; refA: PointCloudData; targetB: PointCloudData; fThreshold?: number };

export type WorkerResponse =
  | { id: number; ok: true; type: 'cloud'; cloud: PointCloudData; summary?: string; durationMs?: number }
  | { id: number; ok: true; type: 'bytes'; bytes: Uint8Array; mime: string; ext: string }
  | { id: number; ok: true; type: 'c2c-diff'; errors: Float32Array; stats: C2CStats }
  | { id: number; ok: false; error: string };

function collectCloudTransferables(cloud: PointCloudData): Transferable[] {
  const list: Transferable[] = [cloud.positions.buffer];
  if (cloud.colors) list.push(cloud.colors.buffer);
  if (cloud.intensities) list.push(cloud.intensities.buffer);
  if (cloud.normals) list.push(cloud.normals.buffer);
  if (cloud.errors) list.push(cloud.errors.buffer);
  return list;
}

self.onmessage = (evt: MessageEvent<WorkerRequest>) => {
  const msg = evt.data;
  try {
    if (msg.type === 'parse') {
      const cloud = parsePointCloudBuffer(msg.buffer, msg.fileName);
      const resp: WorkerResponse = { id: msg.id, ok: true, type: 'cloud', cloud };
      self.postMessage(resp, collectCloudTransferables(cloud));
      return;
    }

    if (msg.type === 'process') {
      const { cloud, summary, durationMs } = runProcessingPipeline(msg.cloud, msg.config);
      const resp: WorkerResponse = { id: msg.id, ok: true, type: 'cloud', cloud, summary, durationMs };
      self.postMessage(resp, collectCloudTransferables(cloud));
      return;
    }

    if (msg.type === 'unproject-rgbd') {
      const depthImg = msg.depthDecoded ?? (msg.depthPngBuffer ? decodeDepthPngBuffer(msg.depthPngBuffer) : null);
      if (!depthImg) throw new Error('Missing depth image payload');
      const cloud = unprojectRgbdToPointCloud(depthImg, msg.rgbDecoded ?? null, msg.intrinsics, msg.name);
      const resp: WorkerResponse = { id: msg.id, ok: true, type: 'cloud', cloud };
      self.postMessage(resp, collectCloudTransferables(cloud));
      return;
    }

    if (msg.type === 'export') {
      const { cloud, options } = msg;
      let bytes: Uint8Array;
      let mime = 'application/octet-stream';
      let ext = '.bin';

      if (options.format === 'glb-points' || options.format === 'glb-mesh') {
        bytes = exportGLB(cloud, {
          mode: options.format === 'glb-mesh' ? 'mesh' : 'points',
          includeColors: options.includeColors,
          splatRadius: options.splatRadius,
        });
        mime = 'model/gltf-binary';
        ext = '.glb';
      } else if (options.format === 'ply-binary' || options.format === 'ply-ascii') {
        bytes = exportPLY(cloud, {
          binary: options.format === 'ply-binary',
          includeColors: options.includeColors,
          includeNormals: options.includeNormals,
        });
        mime = 'application/octet-stream';
        ext = '.ply';
      } else {
        bytes = exportPCD(cloud, {
          binary: options.format === 'pcd-binary',
          includeColors: options.includeColors,
        });
        mime = 'application/octet-stream';
        ext = '.pcd';
      }

      const resp: WorkerResponse = { id: msg.id, ok: true, type: 'bytes', bytes, mime, ext };
      self.postMessage(resp, [bytes.buffer]);
      return;
    }

    if (msg.type === 'c2c-diff') {
      const { errors, stats } = computeCloudToCloudDiff(msg.refA, msg.targetB, msg.fThreshold);
      const resp: WorkerResponse = { id: msg.id, ok: true, type: 'c2c-diff', errors, stats };
      self.postMessage(resp, [errors.buffer]);
      return;
    }
  } catch (err) {
    const resp: WorkerResponse = {
      id: msg.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(resp);
  }
};
