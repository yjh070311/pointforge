use std::collections::HashMap;
use wasm_bindgen::prelude::*;

/// Result returned from Rust/WASM processing operations back to JS/TS.
#[wasm_bindgen]
pub struct WasmCloudResult {
    positions: Vec<f32>,
    colors: Vec<f32>,
    intensities: Vec<f32>,
    count: usize,
}

#[wasm_bindgen]
impl WasmCloudResult {
    #[wasm_bindgen(getter)]
    pub fn count(&self) -> usize {
        self.count
    }

    pub fn positions(&self) -> js_sys::Float32Array {
        js_sys::Float32Array::from(self.positions.as_slice())
    }

    pub fn colors(&self) -> js_sys::Float32Array {
        js_sys::Float32Array::from(self.colors.as_slice())
    }

    pub fn intensities(&self) -> js_sys::Float32Array {
        js_sys::Float32Array::from(self.intensities.as_slice())
    }
}

struct VoxelAccum {
    x: f64,
    y: f64,
    z: f64,
    r: f64,
    g: f64,
    b: f64,
    intensity: f64,
    count: u32,
}

/// O(N) spatial-hash Voxel Grid Downsampling mirroring `src/engine/algorithms/voxelDownsample.ts`.
/// Compile with: `wasm-pack build crates/pointforge-core --target web --out-dir ../../src/engine/wasm-pkg`
#[wasm_bindgen]
pub fn voxel_downsample(
    positions: &[f32],
    colors: &[f32],
    intensities: &[f32],
    voxel_size: f32,
) -> WasmCloudResult {
    let n = positions.len() / 3;
    let has_colors = colors.len() == n * 3;
    let has_intensities = intensities.len() == n;
    let inv = 1.0_f64 / (voxel_size.max(1e-6) as f64);

    let mut min_x = f64::INFINITY;
    let mut min_y = f64::INFINITY;
    let mut min_z = f64::INFINITY;
    for i in 0..n {
        let x = positions[i * 3] as f64;
        let y = positions[i * 3 + 1] as f64;
        let z = positions[i * 3 + 2] as f64;
        if x.is_finite() && y.is_finite() && z.is_finite() {
            if x < min_x { min_x = x; }
            if y < min_y { min_y = y; }
            if z < min_z { min_z = z; }
        }
    }
    if !min_x.is_finite() {
        min_x = 0.0;
        min_y = 0.0;
        min_z = 0.0;
    }

    let mut map: HashMap<(i64, i64, i64), VoxelAccum> = HashMap::with_capacity(n / 2);

    for i in 0..n {
        let x = positions[i * 3] as f64;
        let y = positions[i * 3 + 1] as f64;
        let z = positions[i * 3 + 2] as f64;
        if !x.is_finite() || !y.is_finite() || !z.is_finite() {
            continue;
        }
        let key = (
            ((x - min_x) * inv).floor() as i64,
            ((y - min_y) * inv).floor() as i64,
            ((z - min_z) * inv).floor() as i64,
        );
        let entry = map.entry(key).or_insert(VoxelAccum {
            x: 0.0,
            y: 0.0,
            z: 0.0,
            r: 0.0,
            g: 0.0,
            b: 0.0,
            intensity: 0.0,
            count: 0,
        });
        entry.x += x;
        entry.y += y;
        entry.z += z;
        if has_colors {
            entry.r += colors[i * 3] as f64;
            entry.g += colors[i * 3 + 1] as f64;
            entry.b += colors[i * 3 + 2] as f64;
        }
        if has_intensities {
            entry.intensity += intensities[i] as f64;
        }
        entry.count += 1;
    }

    let out_count = map.len();
    let mut out_pos = Vec::with_capacity(out_count * 3);
    let mut out_col = if has_colors {
        Vec::with_capacity(out_count * 3)
    } else {
        Vec::new()
    };
    let mut out_int = if has_intensities {
        Vec::with_capacity(out_count)
    } else {
        Vec::new()
    };

    for (_, acc) in map {
        let c = acc.count as f64;
        out_pos.push((acc.x / c) as f32);
        out_pos.push((acc.y / c) as f32);
        out_pos.push((acc.z / c) as f32);
        if has_colors {
            out_col.push((acc.r / c) as f32);
            out_col.push((acc.g / c) as f32);
            out_col.push((acc.b / c) as f32);
        }
        if has_intensities {
            out_int.push((acc.intensity / c) as f32);
        }
    }

    WasmCloudResult {
        positions: out_pos,
        colors: out_col,
        intensities: out_int,
        count: out_count,
    }
}

/// Statistical Outlier Removal (SOR) using spatial-hash neighborhood acceleration.
#[wasm_bindgen]
pub fn statistical_outlier_removal(
    positions: &[f32],
    colors: &[f32],
    intensities: &[f32],
    mean_k: usize,
    std_mul: f32,
) -> WasmCloudResult {
    let n = positions.len() / 3;
    if n <= mean_k + 1 {
        return WasmCloudResult {
            positions: positions.to_vec(),
            colors: colors.to_vec(),
            intensities: intensities.to_vec(),
            count: n,
        };
    }

    let mut min_x = f32::INFINITY;
    let mut min_y = f32::INFINITY;
    let mut min_z = f32::INFINITY;
    let mut max_x = f32::NEG_INFINITY;
    let mut max_y = f32::NEG_INFINITY;
    let mut max_z = f32::NEG_INFINITY;
    for i in 0..n {
        let (x, y, z) = (positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]);
        if x < min_x { min_x = x; }
        if y < min_y { min_y = y; }
        if z < min_z { min_z = z; }
        if x > max_x { max_x = x; }
        if y > max_y { max_y = y; }
        if z > max_z { max_z = z; }
    }
    let volume = ((max_x - min_x).max(1e-3) * (max_y - min_y).max(1e-3) * (max_z - min_z).max(1e-3)) as f64;
    let cell_size = ((volume / (n as f64) * (mean_k as f64) * 2.2).cbrt()).max(1e-4) as f32;
    let inv_cell = 1.0 / cell_size;

    let mut grid: HashMap<(i32, i32, i32), Vec<usize>> = HashMap::with_capacity(n / 4);
    for i in 0..n {
        let key = (
            ((positions[i * 3] - min_x) * inv_cell).floor() as i32,
            ((positions[i * 3 + 1] - min_y) * inv_cell).floor() as i32,
            ((positions[i * 3 + 2] - min_z) * inv_cell).floor() as i32,
        );
        grid.entry(key).or_default().push(i);
    }

    let mut mean_dists = vec![0.0_f64; n];
    let mut dists = Vec::with_capacity(64);
    for i in 0..n {
        let (px, py, pz) = (positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]);
        let cx = ((px - min_x) * inv_cell).floor() as i32;
        let cy = ((py - min_y) * inv_cell).floor() as i32;
        let cz = ((pz - min_z) * inv_cell).floor() as i32;

        dists.clear();
        let mut radius = 1;
        while dists.len() < mean_k && radius <= 3 {
            dists.clear();
            for dx in -radius..=radius {
                for dy in -radius..=radius {
                    for dz in -radius..=radius {
                        if let Some(bucket) = grid.get(&(cx + dx, cy + dy, cz + dz)) {
                            for &j in bucket {
                                if j == i { continue; }
                                let ddx = positions[j * 3] - px;
                                let ddy = positions[j * 3 + 1] - py;
                                let ddz = positions[j * 3 + 2] - pz;
                                dists.push((ddx * ddx + ddy * ddy + ddz * ddz).sqrt() as f64);
                            }
                        }
                    }
                }
            }
            radius += 1;
        }

        if dists.is_empty() {
            mean_dists[i] = f64::INFINITY;
            continue;
        }
        dists.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        let take = mean_k.min(dists.len());
        let sum: f64 = dists[..take].iter().sum();
        mean_dists[i] = sum / (take as f64);
    }

    let finite: Vec<f64> = mean_dists.iter().copied().filter(|d| d.is_finite()).collect();
    if finite.is_empty() {
        return WasmCloudResult {
            positions: Vec::new(),
            colors: Vec::new(),
            intensities: Vec::new(),
            count: 0,
        };
    }
    let avg = finite.iter().sum::<f64>() / (finite.len() as f64);
    let var = finite.iter().map(|d| (d - avg) * (d - avg)).sum::<f64>() / (finite.len() as f64);
    let threshold = avg + (std_mul as f64) * var.sqrt();

    let has_colors = colors.len() == n * 3;
    let has_intensities = intensities.len() == n;
    let mut out_pos = Vec::with_capacity(n * 3);
    let mut out_col = if has_colors { Vec::with_capacity(n * 3) } else { Vec::new() };
    let mut out_int = if has_intensities { Vec::with_capacity(n) } else { Vec::new() };
    let mut kept = 0;

    for i in 0..n {
        if mean_dists[i] <= threshold {
            out_pos.push(positions[i * 3]);
            out_pos.push(positions[i * 3 + 1]);
            out_pos.push(positions[i * 3 + 2]);
            if has_colors {
                out_col.push(colors[i * 3]);
                out_col.push(colors[i * 3 + 1]);
                out_col.push(colors[i * 3 + 2]);
            }
            if has_intensities {
                out_int.push(intensities[i]);
            }
            kept += 1;
        }
    }

    WasmCloudResult {
        positions: out_pos,
        colors: out_col,
        intensities: out_int,
        count: kept,
    }
}
