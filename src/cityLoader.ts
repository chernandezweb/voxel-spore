// VOXEL-SPORE // Live OpenStreetMap "Spawn in Any City" Loader & Voxel Map Builder
// Uses Nominatim (geocoding) + Overpass API (real buildings, roads, parks, water)
// with multi-mirror fallback and zero API keys required.
import { BlockId } from './types';

export interface CityPreset {
  name: string;
  lat: number;
  lon: number;
}

export const CITY_PRESETS: CityPreset[] = [
  { name: 'Montreal', lat: 45.5017, lon: -73.5673 },
  { name: 'Old Montreal', lat: 45.5082, lon: -73.5533 },
  { name: 'New York', lat: 40.7580, lon: -73.9855 },
  { name: 'Paris', lat: 48.8584, lon: 2.2945 },
  { name: 'Tokyo', lat: 35.6595, lon: 139.7004 },
];

export interface VoxelCityMap {
  name: string;
  lat: number;
  lon: number;
  radiusBlocks: number; // grid spans [-R..R] in X and Z
  size: number;         // 2 * R + 1
  // Per-column pre-rasterized city data (tiny flat typed arrays!)
  ground: Uint8Array;      // ground surface BlockId
  bldgHeight: Uint8Array;  // 0 = no building, >0 = height in blocks above ground
  bldgStyle: Uint8Array;   // 0=stone, 1=cobble, 2=planks, 3=cyber-glass skyscraper
  bldgEdge: Uint8Array;    // 1 = outer wall perimeter, 0 = hollow interior
  streetLight: Uint8Array; // 1 = place a Cyber Torch lamppost here
  spawnX: number;
  spawnZ: number;
  buildingCount: number;
}

const OVERPASS_MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://lz4.overpass-api.de/api/interpreter',
];

const METERS_PER_BLOCK = 2.2;
const FETCH_RADIUS_M = 200;
const GRID_RADIUS = 100; // 201 x 201 voxels (~440m x 440m real city!)
const GROUND_Y = 5;

export async function geocodeCity(query: string): Promise<CityPreset> {
  const clean = query.trim();
  const preset = CITY_PRESETS.find(p => p.name.toLowerCase() === clean.toLowerCase());
  if (preset) return preset;

  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(clean)}`;
  const resp = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!resp.ok) throw new Error(`Geocoder error (${resp.status})`);
  const arr = (await resp.json()) as { lat: string; lon: string; display_name: string }[];
  if (!arr || arr.length === 0) {
    throw new Error(`City "${clean}" not found`);
  }
  const shortName = arr[0].display_name.split(',')[0].trim();
  return {
    name: shortName || clean,
    lat: parseFloat(arr[0].lat),
    lon: parseFloat(arr[0].lon),
  };
}

interface OsmNode {
  type: 'node';
  id: number;
  lat: number;
  lon: number;
}

interface OsmWay {
  type: 'way';
  id: number;
  nodes: number[];
  tags?: Record<string, string>;
}

type OsmElem = OsmNode | OsmWay;

async function fetchOverpass(lat: number, lon: number): Promise<OsmElem[]> {
  const q = `[out:json][timeout:18];(way["building"](around:${FETCH_RADIUS_M},${lat},${lon});way["highway"](around:${FETCH_RADIUS_M},${lat},${lon});way["leisure"~"park|garden|pitch"](around:${FETCH_RADIUS_M},${lat},${lon});way["natural"="water"](around:${FETCH_RADIUS_M},${lat},${lon}););out body;>;out skel qt;`;

  let lastErr: unknown = null;
  for (const endpoint of OVERPASS_MIRRORS) {
    try {
      const ctrl = new AbortController();
      const timer = window.setTimeout(() => ctrl.abort(), 16000);
      const resp = await fetch(endpoint, {
        method: 'POST',
        body: 'data=' + encodeURIComponent(q),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        signal: ctrl.signal,
      });
      window.clearTimeout(timer);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const json = (await resp.json()) as { elements?: OsmElem[] };
      if (json.elements) return json.elements;
    } catch (err) {
      lastErr = err;
    }
  }
  throw new Error(`OpenStreetMap Overpass busy — try again (${String(lastErr)})`);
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
      for (let gx = x0; gx <= x1; gx++) {
        cb(gx, gz);
      }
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
        if (gx >= 0 && gx < size && gz >= 0 && gz < size) {
          cb(gx, gz);
        }
      }
    }
  }
}

function parseBuildingHeight(tags: Record<string, string>, id: number): number {
  if (tags.height) {
    const m = parseFloat(tags.height);
    if (!Number.isNaN(m) && m > 2) {
      return Math.max(3, Math.min(44, Math.round(m / METERS_PER_BLOCK)));
    }
  }
  if (tags['building:levels']) {
    const lvls = parseFloat(tags['building:levels']);
    if (!Number.isNaN(lvls) && lvls > 0) {
      return Math.max(3, Math.min(44, Math.round(lvls * 1.8) + 1));
    }
  }
  // Sensible varied urban height when OSM height tag is missing
  return 4 + (id % 6);
}

export async function loadVoxelCity(
  query: string,
  onProgress?: (status: string) => void
): Promise<VoxelCityMap> {
  onProgress?.(`LOCATING ${query.toUpperCase()}...`);
  const loc = await geocodeCity(query);

  onProgress?.(`FETCHING ${loc.name.toUpperCase()} MAP...`);
  const elements = await fetchOverpass(loc.lat, loc.lon);

  onProgress?.(`VOXELIZING ${loc.name.toUpperCase()}...`);
  const nodeMap = new Map<number, [number, number]>();
  const cosLat = Math.cos((loc.lat * Math.PI) / 180);
  const mPerDegLat = 111320;
  const mPerDegLon = 111320 * cosLat;

  for (const el of elements) {
    if (el.type === 'node') {
      const vx = ((el.lon - loc.lon) * mPerDegLon) / METERS_PER_BLOCK;
      const vz = -((el.lat - loc.lat) * mPerDegLat) / METERS_PER_BLOCK;
      nodeMap.set(el.id, [vx, vz]);
    }
  }

  const size = GRID_RADIUS * 2 + 1;
  const total = size * size;
  const ground = new Uint8Array(total);
  const bldgHeight = new Uint8Array(total);
  const bldgStyle = new Uint8Array(total);
  const bldgEdge = new Uint8Array(total);
  const streetLight = new Uint8Array(total);

  // Default urban sidewalk/plaza base
  ground.fill(BlockId.COBBLE);

  const parks: [number, number][][] = [];
  const waters: [number, number][][] = [];
  const roads: { pts: [number, number][]; width: number; lit: boolean }[] = [];
  const buildings: { pts: [number, number][]; h: number; style: number }[] = [];

  for (const el of elements) {
    if (el.type !== 'way' || !el.tags || !el.nodes) continue;
    const pts: [number, number][] = [];
    for (const nid of el.nodes) {
      const p = nodeMap.get(nid);
      if (p) pts.push(p);
    }
    if (pts.length < 2) continue;

    const tags = el.tags;
    if (tags.building) {
      const h = parseBuildingHeight(tags, el.id);
      const style = h >= 14 ? 3 : el.id % 3;
      buildings.push({ pts, h, style });
    } else if (tags.natural === 'water') {
      waters.push(pts);
    } else if (tags.leisure) {
      parks.push(pts);
    } else if (tags.highway) {
      const hw = tags.highway;
      const major = hw === 'primary' || hw === 'secondary' || hw === 'trunk' || hw === 'tertiary';
      const foot = hw === 'footway' || hw === 'path' || hw === 'cycleway' || hw === 'steps';
      roads.push({ pts, width: major ? 2 : foot ? 0 : 1, lit: major || hw === 'residential' });
    }
  }

  // 1. Parks -> Grass
  for (const pts of parks) {
    rasterizePolygon(pts, size, GRID_RADIUS, (gx, gz) => {
      ground[gz * size + gx] = BlockId.GRASS;
    });
  }

  // 2. Water -> Water
  for (const pts of waters) {
    rasterizePolygon(pts, size, GRID_RADIUS, (gx, gz) => {
      ground[gz * size + gx] = BlockId.WATER;
    });
  }

  // 3. Roads -> Dark Stone Asphalt + Periodic Cyber Torch Streetlights
  for (const r of roads) {
    for (let i = 0; i < r.pts.length - 1; i++) {
      const [x0, z0] = r.pts[i];
      const [x1, z1] = r.pts[i + 1];
      rasterizeLine(x0, z0, x1, z1, r.width, size, GRID_RADIUS, (gx, gz) => {
        if (ground[gz * size + gx] !== BlockId.WATER) {
          ground[gz * size + gx] = BlockId.STONE;
        }
      });
      if (r.lit && i % 3 === 0) {
        const lx = Math.round(x0 + GRID_RADIUS) + r.width + 1;
        const lz = Math.round(z0 + GRID_RADIUS);
        if (lx >= 1 && lx < size - 1 && lz >= 1 && lz < size - 1) {
          streetLight[lz * size + lx] = 1;
        }
      }
    }
  }

  // 4. Buildings -> Extruded Voxel Footprints
  for (const b of buildings) {
    rasterizePolygon(b.pts, size, GRID_RADIUS, (gx, gz) => {
      const idx = gz * size + gx;
      if (b.h > bldgHeight[idx]) {
        bldgHeight[idx] = b.h;
        bldgStyle[idx] = b.style;
        streetLight[idx] = 0; // no streetlight inside building
      }
    });
  }

  // 5. Mark building perimeter cells so buildings have hollow walkable interiors!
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

  // 6. Pick a clean open street/plaza spawn point closest to (0, 0)
  let spawnX = 0;
  let spawnZ = 0;
  outer: for (let r = 0; r <= 30; r++) {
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
    name: loc.name,
    lat: loc.lat,
    lon: loc.lon,
    radiusBlocks: GRID_RADIUS,
    size,
    ground,
    bldgHeight,
    bldgStyle,
    bldgEdge,
    streetLight,
    spawnX,
    spawnZ,
    buildingCount: buildings.length,
  };
}

export { GROUND_Y as CITY_GROUND_Y };
