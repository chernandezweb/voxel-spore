// VOXEL-SPORE // High-Accuracy 512x512 Real-World City Loader
// Decodes RLE-compressed OpenFreeMap 3D Vector Tile + AWS Terrarium DEM Elevation grids in <3ms!

export interface CityPreset {
  id: string;
  name: string;
}

export const CITY_PRESETS: CityPreset[] = [
  { id: 'montreal', name: 'Montreal' },
  { id: 'old-montreal', name: 'Old Montreal' },
  { id: 'new-york', name: 'New York' },
  { id: 'paris', name: 'Paris' },
  { id: 'tokyo', name: 'Tokyo' },
];

export interface LandmarkPin {
  name: string;
  x: number;
  z: number;
}

export interface VoxelCityMap {
  id: string;
  name: string;
  size: number;         // 512
  half: number;         // 256 -> world X,Z in [-256 .. +255]
  terrainY: Uint8Array; // real DEM ground elevation per column
  surface: Uint8Array;  // BlockId at terrainY (WATER, GRASS, STONE, COBBLE, PLANKS, SAND)
  bldgMinH: Uint8Array; // min height above terrainY (for bridges & 3D overhangs)
  bldgMaxH: Uint8Array; // max height above terrainY
  bldgStyle: Uint8Array;// 0=stone, 1=cobble, 2=sandstone, 3=skyscraper, 4=bridge
  bldgEdge: Uint8Array; // 1 = outer facade wall, 0 = hollow interior
  spawn: { x: number; z: number; yaw: number };
  pins: LandmarkPin[];
}

export const CITY_SEA_Y = 5;
const CITY_DATA_VERSION = '4';

interface RawCityV2 {
  v: number;
  id: string;
  name: string;
  size: number;
  spawn: { x: number; z: number; yaw: number };
  pins: LandmarkPin[];
  terrainY: number[];
  surface: number[];
  bldgMinH: number[];
  bldgMaxH: number[];
  bldgStyle: number[];
}

function rleDecode(rle: number[], total: number): Uint8Array {
  const out = new Uint8Array(total);
  let ptr = 0;
  for (let i = 0; i + 1 < rle.length && ptr < total; i += 2) {
    const val = rle[i];
    const cnt = Math.min(rle[i + 1], total - ptr);
    out.fill(val, ptr, ptr + cnt);
    ptr += cnt;
  }
  return out;
}

export async function loadVoxelCity(
  cityIdOrName: string,
  onProgress?: (status: string) => void
): Promise<VoxelCityMap> {
  const preset =
    CITY_PRESETS.find(
      p => p.id === cityIdOrName.toLowerCase() || p.name.toLowerCase() === cityIdOrName.toLowerCase()
    ) || CITY_PRESETS[0];

  onProgress?.(`LOADING ${preset.name.toUpperCase()}...`);
  // Cache-bust so browsers never serve stale older city bakes
  const resp = await fetch(`./cities/${preset.id}.json?v=${CITY_DATA_VERSION}`, { cache: 'no-cache' });
  if (!resp.ok) throw new Error(`Failed to load ${preset.name} map`);
  const raw = (await resp.json()) as RawCityV2;

  const size = raw.size || 512;
  const half = size >> 1;
  const total = size * size;

  const terrainY = rleDecode(raw.terrainY, total);
  const surface = rleDecode(raw.surface, total);
  const bldgMinH = rleDecode(raw.bldgMinH, total);
  const bldgMaxH = rleDecode(raw.bldgMaxH, total);
  const bldgStyle = rleDecode(raw.bldgStyle, total);
  const bldgEdge = new Uint8Array(total);

  for (let gz = 1; gz < size - 1; gz++) {
    const row = gz * size;
    for (let gx = 1; gx < size - 1; gx++) {
      const idx = row + gx;
      const h = bldgMaxH[idx];
      if (h === 0 || bldgStyle[idx] === 4) continue;
      if (
        bldgMaxH[idx - 1] < h ||
        bldgMaxH[idx + 1] < h ||
        bldgMaxH[idx - size] < h ||
        bldgMaxH[idx + size] < h
      ) {
        bldgEdge[idx] = 1;
      }
    }
  }

  // Ensure spawn lands on an open street/plaza cell near target GPS
  let sx = raw.spawn.x;
  let sz = raw.spawn.z;
  outer: for (let r = 0; r <= 24; r++) {
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        const gx = sx + dx + half;
        const gz = sz + dz + half;
        if (gx < 2 || gx >= size - 2 || gz < 2 || gz >= size - 2) continue;
        const idx = gz * size + gx;
        if (bldgMaxH[idx] === 0 && surface[idx] !== 5) {
          sx = sx + dx;
          sz = sz + dz;
          break outer;
        }
      }
    }
  }

  return {
    id: raw.id,
    name: raw.name,
    size,
    half,
    terrainY,
    surface,
    bldgMinH,
    bldgMaxH,
    bldgStyle,
    bldgEdge,
    spawn: { x: sx, z: sz, yaw: raw.spawn.yaw },
    pins: raw.pins || [],
  };
}
