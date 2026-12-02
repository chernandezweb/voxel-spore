// VOXEL-SPORE // Preselected Real-City Loader (Instant Pre-Baked OSM JSON + Built-in Landmarks)
import { BlockId } from './types';

export interface CityPreset {
  id: string;
  name: string;
  lat: number;
  lon: number;
}

export const CITY_PRESETS: CityPreset[] = [
  { id: 'montreal', name: 'Montreal', lat: 45.5017, lon: -73.5673 },
  { id: 'old-montreal', name: 'Old Montreal', lat: 45.5082, lon: -73.5533 },
  { id: 'new-york', name: 'New York', lat: 40.7580, lon: -73.9855 },
  { id: 'paris', name: 'Paris', lat: 48.8584, lon: 2.2945 },
  { id: 'tokyo', name: 'Tokyo', lat: 35.6595, lon: 139.7004 },
];

export interface VoxelCityMap {
  id: string;
  name: string;
  lat: number;
  lon: number;
  radiusBlocks: number;
  size: number;
  ground: Uint8Array;
  bldgHeight: Uint8Array;
  bldgStyle: Uint8Array;
  bldgEdge: Uint8Array;
  streetLight: Uint8Array;
  spawnX: number;
  spawnZ: number;
  buildingCount: number;
}

interface BakedCityJSON {
  id: string;
  name: string;
  lat: number;
  lon: number;
  bldgs: [number, number, number[]][]; // [height, style, flat [x0,z0,x1,z1,...]]
  roads: [number, number[]][];         // [halfW, flat [x0,z0,...]]
  parks: number[][];
  waters: number[][];
}

const GRID_RADIUS = 100;
export const CITY_GROUND_Y = 5;

function toPairs(flat: number[]): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < flat.length; i += 2) {
    out.push([flat[i], flat[i + 1]]);
  }
  return out;
}

function rasterizePolygon(
  pts: [number, number][],
  size: number,
  radius: number,
  cb: (gx: number, gz: number) => void
): void {
  if (pts.length < 3) return;
  let minZ = size - 1;
  let maxZ = 0;
  for (const [, z] of pts) {
    const iz = Math.floor(z + radius);
    if (iz < minZ) minZ = iz;
    if (iz > maxZ) maxZ = iz;
  }
  minZ = Math.max(0, minZ);
  maxZ = Math.min(size - 1, maxZ);

  const nodesX: number[] = [];
  for (let gz = minZ; gz <= maxZ; gz++) {
    const wz = gz - radius + 0.5;
    nodesX.length = 0;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, zi] = pts[i];
      const [xj, zj] = pts[j];
      if ((zi < wz && zj >= wz) || (zj < wz && zi >= wz)) {
        nodesX.push(xi + ((wz - zi) / (zj - zi)) * (xj - xi));
      }
    }
    nodesX.sort((a, b) => a - b);
    for (let k = 0; k + 1 < nodesX.length; k += 2) {
      const x0 = Math.max(0, Math.floor(nodesX[k] + radius));
      const x1 = Math.min(size - 1, Math.ceil(nodesX[k + 1] + radius));
      for (let gx = x0; gx <= x1; gx++) cb(gx, gz);
    }
  }
}

function rasterizeLine(
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  halfW: number,
  size: number,
  radius: number,
  cb: (gx: number, gz: number) => void
): void {
  const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) * 1.5));
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const cx = Math.round(x0 + (x1 - x0) * t + radius);
    const cz = Math.round(z0 + (z1 - z0) * t + radius);
    for (let dz = -halfW; dz <= halfW; dz++) {
      for (let dx = -halfW; dx <= halfW; dx++) {
        const gx = cx + dx;
        const gz = cz + dz;
        if (gx >= 0 && gx < size && gz >= 0 && gz < size) cb(gx, gz);
      }
    }
  }
}

function buildMapFromBaked(data: BakedCityJSON): VoxelCityMap {
  const size = GRID_RADIUS * 2 + 1;
  const total = size * size;
  const ground = new Uint8Array(total);
  const bldgHeight = new Uint8Array(total);
  const bldgStyle = new Uint8Array(total);
  const bldgEdge = new Uint8Array(total);
  const streetLight = new Uint8Array(total);

  ground.fill(BlockId.COBBLE);

  for (const flat of data.parks) {
    rasterizePolygon(toPairs(flat), size, GRID_RADIUS, (gx, gz) => {
      ground[gz * size + gx] = BlockId.GRASS;
    });
  }

  for (const flat of data.waters) {
    rasterizePolygon(toPairs(flat), size, GRID_RADIUS, (gx, gz) => {
      ground[gz * size + gx] = BlockId.WATER;
    });
  }

  for (const [halfW, flat] of data.roads) {
    const pts = toPairs(flat);
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, z0] = pts[i];
      const [x1, z1] = pts[i + 1];
      rasterizeLine(x0, z0, x1, z1, halfW, size, GRID_RADIUS, (gx, gz) => {
        if (ground[gz * size + gx] !== BlockId.WATER) {
          ground[gz * size + gx] = BlockId.STONE;
        }
      });
      if (halfW >= 1 && i % 3 === 0) {
        const lx = Math.round(x0 + GRID_RADIUS) + halfW + 1;
        const lz = Math.round(z0 + GRID_RADIUS);
        if (lx >= 1 && lx < size - 1 && lz >= 1 && lz < size - 1) {
          streetLight[lz * size + lx] = 1;
        }
      }
    }
  }

  for (const [h, style, flat] of data.bldgs) {
    rasterizePolygon(toPairs(flat), size, GRID_RADIUS, (gx, gz) => {
      const idx = gz * size + gx;
      if (h > bldgHeight[idx]) {
        bldgHeight[idx] = h;
        bldgStyle[idx] = style;
        streetLight[idx] = 0;
      }
    });
  }

  for (let gz = 1; gz < size - 1; gz++) {
    for (let gx = 1; gx < size - 1; gx++) {
      const idx = gz * size + gx;
      const h = bldgHeight[idx];
      if (h === 0) continue;
      if (
        bldgHeight[idx - 1] < h ||
        bldgHeight[idx + 1] < h ||
        bldgHeight[idx - size] < h ||
        bldgHeight[idx + size] < h
      ) {
        bldgEdge[idx] = 1;
      }
    }
  }

  let spawnX = 0;
  let spawnZ = 0;
  outer: for (let r = 0; r <= 35; r++) {
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        const gx = GRID_RADIUS + dx;
        const gz = GRID_RADIUS + dz;
        const idx = gz * size + gx;
        if (bldgHeight[idx] === 0 && ground[idx] !== BlockId.WATER) {
          spawnX = dx;
          spawnZ = dz;
          break outer;
        }
      }
    }
  }

  return {
    id: data.id,
    name: data.name,
    lat: data.lat,
    lon: data.lon,
    radiusBlocks: GRID_RADIUS,
    size,
    ground,
    bldgHeight,
    bldgStyle,
    bldgEdge,
    streetLight,
    spawnX,
    spawnZ,
    buildingCount: data.bldgs.length,
  };
}

/** Deterministic offline architectural city blueprint fallback (guarantees 100% instant load!) */
function buildProceduralCity(preset: CityPreset): BakedCityJSON {
  const bldgs: [number, number, number[]][] = [];
  const roads: [number, number[]][] = [];
  const parks: number[][] = [];
  const waters: number[][] = [];

  const rect = (x0: number, z0: number, x1: number, z1: number) => [x0, z0, x1, z0, x1, z1, x0, z1];
  const hash = (a: number, b: number) => {
    let n = Math.imul(a + 37, 374761393) + Math.imul(b + 19, 668265263) + preset.id.charCodeAt(0) * 997;
    n = (n ^ (n >>> 13)) >>> 0;
    return ((Math.imul(n, 1274126177) >>> 0) % 1000) / 1000;
  };

  // Avenue grid
  const step = preset.id === 'old-montreal' ? 20 : preset.id === 'paris' ? 24 : 22;
  for (let i = -88; i <= 88; i += step) {
    roads.push([2, [-95, i, 95, i]]);
    roads.push([2, [i, -95, i, 95]]);
  }

  if (preset.id === 'montreal') {
    // Dorchester Square park + Place Ville Marie cruciform skyscraper + downtown skyline
    parks.push(rect(-20, 4, -2, 20));
    bldgs.push([38, 3, rect(6, -16, 18, -10)]);
    bldgs.push([38, 3, rect(9, -19, 15, -7)]);
    bldgs.push([42, 3, rect(28, 6, 40, 18)]);
  } else if (preset.id === 'old-montreal') {
    // St. Lawrence Riverfront + Place Jacques-Cartier + Notre-Dame twin towers
    waters.push(rect(-95, 42, 95, 95));
    parks.push(rect(-12, 22, 12, 38));
    bldgs.push([24, 1, rect(-18, -18, -12, -12)]);
    bldgs.push([24, 1, rect(-8, -18, -2, -12)]);
    bldgs.push([15, 1, rect(-18, -16, -2, -6)]);
  } else if (preset.id === 'paris') {
    // Champ de Mars + Seine + Eiffel Tower stepped silhouette
    waters.push(rect(-95, -80, 95, -58));
    parks.push(rect(-22, -48, 22, 48));
    bldgs.push([12, 3, rect(-10, -10, 10, 10)]);
    bldgs.push([24, 3, rect(-7, -7, 7, 7)]);
    bldgs.push([36, 3, rect(-4, -4, 4, 4)]);
    bldgs.push([44, 3, rect(-2, -2, 2, 2)]);
  } else if (preset.id === 'tokyo') {
    // Shibuya Scramble Crossing + diagonal neon avenue + dense cyber towers
    roads.push([3, [-80, -80, 80, 80]]);
    roads.push([3, [-80, 80, 80, -80]]);
  } else {
    // New York Midtown + Central Park edge
    parks.push(rect(-90, -90, 90, -56));
  }

  // Fill surrounding city blocks with realistic buildings
  for (let bz = -88; bz < 88; bz += step) {
    for (let bx = -88; bx < 88; bx += step) {
      if (Math.abs(bx) < 22 && Math.abs(bz) < 22) continue;
      if (preset.id === 'old-montreal' && bz > 34) continue;
      if (preset.id === 'paris' && (bz < -52 || (Math.abs(bx) < 24 && Math.abs(bz) < 50))) continue;
      if (preset.id === 'new-york' && bz < -52) continue;

      const r = hash(bx, bz);
      if (r < 0.12) {
        parks.push(rect(bx + 4, bz + 4, bx + step - 4, bz + step - 4));
        continue;
      }
      const maxH =
        preset.id === 'new-york' ? 38 : preset.id === 'tokyo' ? 34 : preset.id === 'montreal' ? 30 : preset.id === 'paris' ? 14 : 11;
      const minH = preset.id === 'old-montreal' || preset.id === 'paris' ? 6 : 10;
      const h = Math.round(minH + r * (maxH - minH));
      const style =
        preset.id === 'tokyo' ? 3 : preset.id === 'old-montreal' ? (r > 0.5 ? 1 : 2) : h >= 16 ? 3 : Math.floor(r * 3);
      bldgs.push([h, style, rect(bx + 4, bz + 4, bx + step - 4, bz + step - 4)]);
    }
  }

  return { id: preset.id, name: preset.name, lat: preset.lat, lon: preset.lon, bldgs, roads, parks, waters };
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

  try {
    const resp = await fetch(`./cities/${preset.id}.json`);
    if (resp.ok) {
      const ct = resp.headers.get('content-type') || '';
      if (ct.includes('json')) {
        const baked = (await resp.json()) as BakedCityJSON;
        if (baked && Array.isArray(baked.bldgs) && baked.bldgs.length > 0) {
          return buildMapFromBaked(baked);
        }
      }
    }
  } catch {
    // fall back seamlessly to built-in city blueprint
  }

  return buildMapFromBaked(buildProceduralCity(preset));
}
