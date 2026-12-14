import type {
  C2CStats,
  ClipBoxConfig,
  MeasurementSegment,
  PointCloudData,
  ProcessingConfig,
} from '../../types/pointcloud';

export interface QcReportParams {
  cloudA: PointCloudData | null;
  cloudB?: PointCloudData | null;
  c2c?: C2CStats | null;
  measurements?: MeasurementSegment[];
  processingConfig?: ProcessingConfig | null;
  clipBox?: ClipBoxConfig | null;
  snapshotDataUrl?: string | null;
  generatedAt?: string;
}

export interface QcCloudSummary {
  id: string;
  name: string;
  format: string;
  count: number;
  originalCount: number;
  retentionPercent: number;
  invalidCount: number;
  nanHealth: 'CLEAN' | 'SANITIZED';
  bboxMin: [number, number, number];
  bboxMax: [number, number, number];
  bboxSize: [number, number, number];
  center: [number, number, number];
  boundingRadius: number;
  attributes: {
    rgb: boolean;
    intensity: boolean;
    normals: boolean;
    c2cError: boolean;
  };
  estimatedMemoryMB: number;
  pipelineSummary: string;
  parseTimeMs?: number;
  processTimeMs?: number;
}

function fmtNum(v: number, digits = 4): string {
  if (!Number.isFinite(v)) return 'N/A';
  return v.toFixed(digits);
}

function fmtVec3(v: [number, number, number], digits = 3): string {
  return `(${v[0].toFixed(digits)}, ${v[1].toFixed(digits)}, ${v[2].toFixed(digits)})`;
}

const LATEX_ESCAPE_MAP: Record<string, string> = {
  '\\': '\\textbackslash{}',
  '_': '\\_',
  '%': '\\%',
  '&': '\\&',
  '#': '\\#',
  '$': '\\$',
  '{': '\\{',
  '}': '\\}',
  '^': '\\textasciicircum{}',
  '~': '\\textasciitilde{}',
};

function escapeLatex(text: string): string {
  return text.replace(/[\\_%&#${}^~]/g, (ch) => LATEX_ESCAPE_MAP[ch] ?? ch);
}

function summarizeCloud(cloud: PointCloudData): QcCloudSummary {
  const originalCount = cloud.metadata?.originalCount ?? cloud.count;
  const retentionPercent =
    originalCount > 0 ? +((cloud.count / originalCount) * 100).toFixed(2) : 100;
  return {
    id: cloud.id,
    name: cloud.name,
    format: cloud.format,
    count: cloud.count,
    originalCount,
    retentionPercent,
    invalidCount: cloud.stats.invalidCount,
    nanHealth: cloud.stats.invalidCount === 0 ? 'CLEAN' : 'SANITIZED',
    bboxMin: cloud.stats.min,
    bboxMax: cloud.stats.max,
    bboxSize: cloud.stats.size,
    center: cloud.stats.center,
    boundingRadius: cloud.stats.boundingRadius,
    attributes: {
      rgb: cloud.stats.hasColors,
      intensity: cloud.stats.hasIntensity,
      normals: cloud.stats.hasNormals,
      c2cError: Boolean(cloud.errors && cloud.errors.length === cloud.count),
    },
    estimatedMemoryMB: cloud.stats.estimatedMemoryMB,
    pipelineSummary: cloud.metadata?.pipelineSummary ?? 'Raw / Unmodified',
    parseTimeMs: cloud.metadata?.parseTimeMs,
    processTimeMs: cloud.metadata?.processTimeMs,
  };
}

function resolveC2C(params: QcReportParams): C2CStats | null {
  return params.c2c ?? params.cloudB?.metadata?.c2c ?? params.cloudA?.metadata?.c2c ?? null;
}

function formatCloudMarkdownBlock(label: string, summary: QcCloudSummary): string {
  const attrs: string[] = [];
  if (summary.attributes.rgb) attrs.push('RGB');
  if (summary.attributes.intensity) attrs.push('Intensity');
  if (summary.attributes.normals) attrs.push('Normals');
  if (summary.attributes.c2cError) attrs.push('C2C Error');

  const lines = [
    `### ${label}: \`${summary.name}\``,
    '',
    '| Property | Value |',
    '|---|---|',
    `| Format | \`${summary.format.toUpperCase()}\` |`,
    `| Point Count | ${summary.count.toLocaleString()} (Original: ${summary.originalCount.toLocaleString()}, Retention: ${summary.retentionPercent}%) |`,
    `| NaN / Invalid Health | **${summary.nanHealth}** (${summary.invalidCount.toLocaleString()} invalid points filtered) |`,
    `| BBox Size (W × H × D) | ${fmtNum(summary.bboxSize[0], 3)} × ${fmtNum(summary.bboxSize[1], 3)} × ${fmtNum(summary.bboxSize[2], 3)} |`,
    `| BBox Min / Max | ${fmtVec3(summary.bboxMin, 3)} → ${fmtVec3(summary.bboxMax, 3)} |`,
    `| Centroid / Bounding Radius | ${fmtVec3(summary.center, 3)} / R = ${fmtNum(summary.boundingRadius, 3)} |`,
    `| Attributes | ${attrs.length > 0 ? attrs.join(', ') : 'XYZ only'} |`,
    `| Memory Footprint | ${summary.estimatedMemoryMB.toFixed(2)} MB |`,
    `| Pipeline Summary | ${summary.pipelineSummary} |`,
  ];

  if (summary.parseTimeMs !== undefined || summary.processTimeMs !== undefined) {
    const parts: string[] = [];
    if (summary.parseTimeMs !== undefined) parts.push(`Parse: ${summary.parseTimeMs} ms`);
    if (summary.processTimeMs !== undefined) parts.push(`Process: ${summary.processTimeMs} ms`);
    lines.push(`| Timings | ${parts.join(' · ')} |`);
  }

  return lines.join('\n');
}

function formatPipelineConfig(cfg: ProcessingConfig): string {
  const steps: string[] = [];
  if (cfg.swapYZ) steps.push('Swap Y↔Z');
  if (cfg.enableVoxel) steps.push(`Voxel Downsample (leaf=${cfg.voxelSize})`);
  if (cfg.enableSor) steps.push(`SOR (meanK=${cfg.sorMeanK}, stdRatio=${cfg.sorStdRatio})`);
  if (cfg.centerToOrigin) steps.push('Center to Origin');
  if (cfg.alignGround) steps.push('Align Ground (minY=0)');
  return steps.length > 0 ? steps.join(' → ') : 'Identity (No active filters)';
}

/**
 * Generate a self-contained Markdown QC Audit Report including:
 * - Slot A & Slot B geometry statistics, NaN health, and pipeline provenance
 * - Quantitative C2C metrology metrics as both Markdown table and ready-to-paste LaTeX `\begin{table}`
 * - Active 3D ruler measurements
 */
export function generateQcMarkdownReport(params: QcReportParams): string {
  const generatedAt = params.generatedAt ?? new Date().toISOString();
  const summaryA = params.cloudA ? summarizeCloud(params.cloudA) : null;
  const summaryB = params.cloudB ? summarizeCloud(params.cloudB) : null;
  const c2c = resolveC2C(params);
  const measurements = params.measurements ?? [];

  const sections: string[] = [
    '# PointForge 3D/RGB-D Quality Control Audit Report',
    '',
    `- **Generated At**: \`${generatedAt}\``,
    '- **Execution Mode**: 100% Local Zero-Upload Browser Sandbox',
  ];

  if (params.processingConfig) {
    sections.push(`- **Active Processing Pipeline**: ${formatPipelineConfig(params.processingConfig)}`);
  }

  if (params.clipBox?.enabled) {
    sections.push(
      `- **Active 3D Clip Box (Normalized)**: min=${fmtVec3(params.clipBox.min, 2)}, max=${fmtVec3(params.clipBox.max, 2)}`
    );
  }

  sections.push('', '## 1. Geometry Inventory & NaN Health', '');

  if (summaryA) {
    sections.push(formatCloudMarkdownBlock('Slot A (Reference)', summaryA), '');
  } else {
    sections.push('_Slot A is empty._', '');
  }

  if (summaryB) {
    sections.push(formatCloudMarkdownBlock('Slot B (Target / Comparison)', summaryB), '');
  }

  // Section 2: C2C Quantitative Metrology
  sections.push('## 2. Cloud-to-Cloud (C2C) Quantitative Metrology', '');
  if (c2c) {
    const refLabel = summaryA?.name ?? 'Slot A';
    const tgtLabel = summaryB?.name ?? 'Slot B';
    const fScorePct = `${(c2c.fScore * 100).toFixed(2)}%`;

    sections.push(
      `Comparison: **${tgtLabel}** (Target) against **${refLabel}** (Reference)`,
      '',
      '| Metric | Value | Description |',
      '|---|---:|---|',
      `| RMSE | ${fmtNum(c2c.rmse, 5)} | Root Mean Square NN Error (B → A) |`,
      `| MAE | ${fmtNum(c2c.mae, 5)} | Mean Absolute NN Error (B → A) |`,
      `| P95 | ${fmtNum(c2c.p95, 5)} | 95th Percentile NN Error (B → A) |`,
      `| Max Error | ${fmtNum(c2c.max, 5)} | Worst-case Outlier NN Distance |`,
      `| Chamfer (L1 Sym.) | ${fmtNum(c2c.chamfer, 5)} | Symmetric Bidirectional Mean Distance |`,
      `| F-Score@τ | ${fScorePct} (${fmtNum(c2c.fScore, 4)}) | Harmonic Mean of Precision & Recall at τ = ${fmtNum(c2c.fThreshold, 5)} |`,
      `| Evaluated Points | ${c2c.count.toLocaleString()} | Target cloud point count |`,
      `| Compute Time | ${c2c.durationMs} ms | Local Web Worker execution time |`,
      '',
      '### Paper-Ready LaTeX Table',
      '',
      '```latex',
      '\\begin{table}[t]',
      '  \\centering',
      `  \\caption{Cloud-to-Cloud quantitative evaluation of ${escapeLatex(tgtLabel)} against ${escapeLatex(refLabel)} ($\\tau = ${fmtNum(c2c.fThreshold, 4)}$).}`,
      '  \\label{tab:pointforge-c2c-qc}',
      '  \\begin{tabular}{lcccccc}',
      '    \\toprule',
      '    Target Cloud & RMSE $\\downarrow$ & MAE $\\downarrow$ & P95 $\\downarrow$ & Max $\\downarrow$ & Chamfer $\\downarrow$ & F-Score@$\\tau$ $\\uparrow$ \\\\',
      '    \\midrule',
      `    ${escapeLatex(tgtLabel)} & ${fmtNum(c2c.rmse, 4)} & ${fmtNum(c2c.mae, 4)} & ${fmtNum(c2c.p95, 4)} & ${fmtNum(c2c.max, 4)} & ${fmtNum(c2c.chamfer, 4)} & ${(c2c.fScore * 100).toFixed(2)}\\% \\\\`,
      '    \\bottomrule',
      '  \\end{tabular}',
      '\\end{table}',
      '```',
      ''
    );
  } else {
    sections.push('_No C2C metrology comparison has been computed yet._', '');
  }

  // Section 3: 3D Ruler Measurements
  sections.push('## 3. 3D Ruler Measurements', '');
  if (measurements.length > 0) {
    sections.push(
      '| # | ID | P1 (X, Y, Z) | P2 (X, Y, Z) | Distance (D) | ΔX | ΔY | ΔZ |',
      '|---:|---|---|---|---:|---:|---:|---:|'
    );
    measurements.forEach((seg, idx) => {
      sections.push(
        `| ${idx + 1} | \`${seg.id}\` | ${fmtVec3(seg.p1, 4)} | ${fmtVec3(seg.p2, 4)} | **${fmtNum(seg.distance, 4)}** | ${fmtNum(seg.delta[0], 4)} | ${fmtNum(seg.delta[1], 4)} | ${fmtNum(seg.delta[2], 4)} |`
      );
    });
    sections.push('');
  } else {
    sections.push('_No active 3D ruler measurements recorded._', '');
  }

  if (params.snapshotDataUrl) {
    sections.push(
      '## 4. Viewport Snapshot',
      '',
      `![PointForge Viewport Snapshot](${params.snapshotDataUrl})`,
      ''
    );
  }

  return sections.join('\n');
}

/**
 * Generate a structured JSON QC Audit Report suitable for CI/QA automation and archival.
 */
export function generateQcJsonReport(params: QcReportParams): string {
  const generatedAt = params.generatedAt ?? new Date().toISOString();
  const c2c = resolveC2C(params);

  const payload = {
    schemaVersion: '1.0.0',
    generator: 'PointForge QC Auditor',
    generatedAt,
    slotA: params.cloudA ? summarizeCloud(params.cloudA) : null,
    slotB: params.cloudB ? summarizeCloud(params.cloudB) : null,
    c2c,
    measurements: params.measurements ?? [],
    processingConfig: params.processingConfig ?? null,
    clipBox: params.clipBox ?? null,
    hasSnapshot: Boolean(params.snapshotDataUrl),
    ...(params.snapshotDataUrl ? { snapshotDataUrl: params.snapshotDataUrl } : {}),
  };

  return JSON.stringify(payload, null, 2);
}
