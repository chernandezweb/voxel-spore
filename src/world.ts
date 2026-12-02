// VOXEL-SPORE 3D // Chunked 3D Voxel World (16x16x24) + Fast 3D DDA Raycasting
// Flat Uint8Array storage (6 KB/chunk), dirty-mesh tracking, & delta-only persistence.
import { BLOCK_DEFS, BlockId } from './types';
import { CITY_SEA_Y, VoxelCityMap } from './cityLoader';
import { buildCityLandmarks, CityLandmarkData } from './cityLandmarks';

export const CHUNK_SIZE = 16;
export const WORLD_H = 88; // y = 0 (bedrock) .. 87 (Mount Royal + skyscrapers + Eiffel Tower!)
export const SEA_LEVEL = 5;

export interface Chunk {
  cx: number;
  cz: number;
  blocks: Uint8Array; // size = CHUNK_SIZE * CHUNK_SIZE * WORLD_H
  heightMap: Uint8Array;
  meshDirty: boolean;
}

export interface RaycastHit {
  tx: number;
  ty: number;
  tz: number;
  nx: number; // hit face normal (-1, 0, or 1)
  ny: number;
  nz: number;
  dist: number;
}

function hash2D(x: number, z: number, seed: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(z, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

function valueNoise2D(x: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = smoothstep(x - ix);
  const fz = smoothstep(z - iz);

  const v00 = hash2D(ix, iz, seed);
  const v10 = hash2D(ix + 1, iz, seed);
  const v01 = hash2D(ix, iz + 1, seed);
  const v11 = hash2D(ix + 1, iz + 1, seed);

  const a = v00 + (v10 - v00) * fx;
  const b = v01 + (v11 - v01) * fx;
  return a + (b - a) * fz;
}

function fbm2D(x: number, z: number, seed: number, octaves = 3): number {
  let val = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    val += valueNoise2D(x * freq, z * freq, seed + i * 101) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.02;
  }
  return val / norm;
}

export class VoxelWorld {
  readonly seed: number;
  chunks = new Map<string, Chunk>();
  private intChunks = new Map<number, Chunk>();
  private edits = new Map<string, BlockId>();
  city: VoxelCityMap | null = null;
  landmarks: CityLandmarkData | null = null;
  dirtyForSave = false;

  constructor(seed = 20742) {
    this.seed = seed;
  }

  setCityMap(city: VoxelCityMap | null): void {
    this.city = city;
    this.landmarks = city ? buildCityLandmarks(city) : null;
    this.chunks.clear();
    this.intChunks.clear();
    this.edits.clear();
  }

  chunkKey(cx: number, cz: number): string {
    return `${cx},${cz}`;
  }

  private intKey(cx: number, cz: number): number {
    return ((cx + 8192) << 14) ^ (cz + 8192);
  }

  private editKey(tx: number, ty: number, tz: number): string {
    return `${tx},${ty},${tz}`;
  }

  blockIndex(lx: number, y: number, lz: number): number {
    return (y << 8) | (lz << 4) | lx;
  }

  peekChunk(cx: number, cz: number): Chunk | undefined {
    return this.intChunks.get(this.intKey(cx, cz));
  }

  getChunk(cx: number, cz: number): Chunk {
    const ik = this.intKey(cx, cz);
    let ch = this.intChunks.get(ik);
    if (!ch) {
      ch = this.generateChunk(cx, cz);
      this.intChunks.set(ik, ch);
      this.chunks.set(this.chunkKey(cx, cz), ch);
      this.markChunkDirty(cx - 1, cz);
      this.markChunkDirty(cx + 1, cz);
      this.markChunkDirty(cx, cz - 1);
      this.markChunkDirty(cx, cz + 1);
    }
    return ch;
  }

  markChunkDirty(cx: number, cz: number): void {
    const ch = this.intChunks.get(this.intKey(cx, cz));
    if (ch) ch.meshDirty = true;
  }

  private generateChunk(cx: number, cz: number): Chunk {
    const blocks = new Uint8Array(CHUNK_SIZE * CHUNK_SIZE * WORLD_H);
    const heightMap = new Uint8Array(CHUNK_SIZE * CHUNK_SIZE);

    const baseX = cx * CHUNK_SIZE;
    const baseZ = cz * CHUNK_SIZE;

    if (this.city) {
      return this.generateCityChunk(cx, cz, this.city, blocks, heightMap);
    }

    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      const wz = baseZ + lz;
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const wx = baseX + lx;
        const distSpawn = Math.hypot(wx, wz);

        const rawElev = fbm2D(wx * 0.036, wz * 0.036, this.seed, 3);
        const ridge = fbm2D(wx * 0.075 + 19, wz * 0.075 - 11, this.seed + 311, 2);
        const biomeVal = fbm2D(wx * 0.025 + 31.7, wz * 0.025 - 17.3, this.seed + 777, 2);
        const isSporeBiome = biomeVal > 0.62 && distSpawn > 10;

        let h = Math.round(3 + rawElev * 9.5 + (ridge > 0.68 ? (ridge - 0.68) * 10 : 0));
        if (distSpawn < 7) {
          h = 7; // flat safe spawn clearing
        }
        h = Math.max(2, Math.min(15, h));

        blocks[this.blockIndex(lx, 0, lz)] = BlockId.BEDROCK;

        for (let y = 1; y <= h; y++) {
          let b: BlockId;
          if (y === h) {
            if (h <= SEA_LEVEL) b = BlockId.SAND;
            else if (h >= 12) b = BlockId.STONE;
            else if (isSporeBiome) b = BlockId.SPORE_GRASS;
            else b = BlockId.GRASS;
          } else if (y >= h - 2 && h <= 11) {
            b = h <= SEA_LEVEL ? BlockId.SAND : BlockId.DIRT;
          } else {
            b = BlockId.STONE;
          }

          if (b === BlockId.STONE) {
            const r = hash2D(wx * 7 + y * 13, wz * 11 - y * 5, this.seed + 999);
            if (r > 0.94) b = BlockId.CRYSTAL_ORE;
            else if (r > 0.895) b = BlockId.GOLD_ORE;
            else if (r > 0.81) b = BlockId.COAL_ORE;
          }

          blocks[this.blockIndex(lx, y, lz)] = b;
        }

        if (h < SEA_LEVEL) {
          for (let y = h + 1; y <= SEA_LEVEL; y++) {
            blocks[this.blockIndex(lx, y, lz)] = BlockId.WATER;
          }
          heightMap[lz * CHUNK_SIZE + lx] = SEA_LEVEL;
        } else {
          heightMap[lz * CHUNK_SIZE + lx] = h;
        }
      }
    }

    // Procedural 3D Voxel Trees & Cyber-Crystal Spires
    for (let lz = 2; lz < CHUNK_SIZE - 2; lz++) {
      const wz = baseZ + lz;
      for (let lx = 2; lx < CHUNK_SIZE - 2; lx++) {
        const wx = baseX + lx;
        if (Math.hypot(wx, wz) < 5) continue;

        const topY = heightMap[lz * CHUNK_SIZE + lx];
        if (topY <= SEA_LEVEL || topY > 12) continue;
        const surf = blocks[this.blockIndex(lx, topY, lz)];
        if (surf !== BlockId.GRASS && surf !== BlockId.SPORE_GRASS) continue;

        const r = hash2D(wx, wz, this.seed + 555);
        if (surf === BlockId.GRASS && r > 0.972) {
          const trunkH = r > 0.986 ? 4 : 3;
          for (let ty = 1; ty <= trunkH; ty++) {
            if (topY + ty < WORLD_H) {
              blocks[this.blockIndex(lx, topY + ty, lz)] = BlockId.WOOD;
            }
          }
          const crownY = topY + trunkH;
          for (let dz = -1; dz <= 1; dz++) {
            for (let dx = -1; dx <= 1; dx++) {
              if (crownY < WORLD_H && (dx !== 0 || dz !== 0)) {
                blocks[this.blockIndex(lx + dx, crownY, lz + dz)] = BlockId.LEAVES;
              }
              if (crownY + 1 < WORLD_H) {
                blocks[this.blockIndex(lx + dx, crownY + 1, lz + dz)] = BlockId.LEAVES;
              }
              if (crownY + 2 < WORLD_H && Math.abs(dx) + Math.abs(dz) <= 1) {
                blocks[this.blockIndex(lx + dx, crownY + 2, lz + dz)] = BlockId.LEAVES;
              }
            }
          }
        } else if (surf === BlockId.SPORE_GRASS && r > 0.974) {
          if (topY + 1 < WORLD_H) blocks[this.blockIndex(lx, topY + 1, lz)] = BlockId.CRYSTAL_ORE;
          if (topY + 2 < WORLD_H) blocks[this.blockIndex(lx, topY + 2, lz)] = BlockId.CRYSTAL_ORE;
          if (r > 0.988 && topY + 3 < WORLD_H) blocks[this.blockIndex(lx, topY + 3, lz)] = BlockId.CRYSTAL_ORE;
        }
      }
    }

    // Apply saved edits & refresh heightmap
    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      const wz = baseZ + lz;
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const wx = baseX + lx;
        for (let y = 0; y < WORLD_H; y++) {
          const edited = this.edits.get(this.editKey(wx, y, wz));
          if (edited !== undefined) {
            blocks[this.blockIndex(lx, y, lz)] = edited;
          }
        }
        let top = 0;
        for (let y = WORLD_H - 1; y >= 0; y--) {
          if (blocks[this.blockIndex(lx, y, lz)] !== BlockId.AIR) {
            top = y;
            break;
          }
        }
        heightMap[lz * CHUNK_SIZE + lx] = top;
      }
    }

    return { cx, cz, blocks, heightMap, meshDirty: true };
  }

  private generateCityChunk(
    cx: number,
    cz: number,
    city: VoxelCityMap,
    blocks: Uint8Array,
    heightMap: Uint8Array
  ): Chunk {
    const baseX = cx * CHUNK_SIZE;
    const baseZ = cz * CHUNK_SIZE;
    const half = city.half;
    const size = city.size;

    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      const wz = baseZ + lz;
      const gz = wz + half;
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const wx = baseX + lx;
        const gx = wx + half;

        blocks[this.blockIndex(lx, 0, lz)] = BlockId.BEDROCK;

        const inCity = gx >= 0 && gx < size && gz >= 0 && gz < size;
        if (!inCity) {
          for (let y = 1; y < CITY_SEA_Y; y++) blocks[this.blockIndex(lx, y, lz)] = BlockId.STONE;
          blocks[this.blockIndex(lx, CITY_SEA_Y, lz)] = BlockId.WATER;
          heightMap[lz * CHUNK_SIZE + lx] = CITY_SEA_Y;
          continue;
        }

        const idx = gz * size + gx;
        const gy = Math.max(2, Math.min(WORLD_H - 6, city.terrainY[idx]));
        const surf = city.surface[idx] as BlockId;

        // Fill real 3D DEM topography foundation up to gy!
        for (let y = 1; y < gy; y++) {
          blocks[this.blockIndex(lx, y, lz)] = y < gy - 2 ? BlockId.STONE : surf === BlockId.WATER ? BlockId.SAND : BlockId.DIRT;
        }
        blocks[this.blockIndex(lx, gy, lz)] = surf;
        let topY = gy;

        // Check if reserved for a fine sculpted 3D landmark (Eiffel lattice, Clock Tower, Ferris Wheel, Biosphere)
        let inClearBox = false;
        if (this.landmarks) {
          for (const [x0, z0, x1, z1] of this.landmarks.clearBoxes) {
            if (wx >= x0 && wx <= x1 && wz >= z0 && wz <= z1) {
              inClearBox = true;
              break;
            }
          }
        }

        const maxH = inClearBox ? 0 : city.bldgMaxH[idx];
        const minH = city.bldgMinH[idx];
        const style = city.bldgStyle[idx];

        if (maxH > 0 && style === 4) {
          // REAL GPS HIGHWAY BRIDGE OVER WATER (Jacques-Cartier, Concorde, Victoria, Samuel-De Champlain!)
          const deckY = Math.min(WORLD_H - 16, gy + minH);
          // 2-block thick solid roadway slab so sloped shore ramps & diagonal spans NEVER leave floating gaps!
          blocks[this.blockIndex(lx, Math.max(gy + 1, deckY - 1), lz)] = BlockId.COBBLE;
          blocks[this.blockIndex(lx, deckY, lz)] = BlockId.STONE;
          topY = deckY;

          const isPier = (Math.abs(wx) % 18 <= 1) && (Math.abs(wz) % 18 <= 1);
          if (isPier) {
            for (let y = gy; y < deckY; y++) {
              blocks[this.blockIndex(lx, y, lz)] = BlockId.COBBLE;
            }
          }

          const isBridgeEdge =
            (gx > 0 && city.bldgStyle[idx - 1] !== 4) ||
            (gx < size - 1 && city.bldgStyle[idx + 1] !== 4) ||
            (gz > 0 && city.bldgStyle[idx - size] !== 4) ||
            (gz < size - 1 && city.bldgStyle[idx + size] !== 4);

          if (isBridgeEdge) {
            // Continuous solid bridge guardrail + illuminated highway lamps
            blocks[this.blockIndex(lx, deckY + 1, lz)] = BlockId.CYBER_WALL;
            topY = deckY + 1;
            if ((Math.abs(wx + wz) % 12) === 0 && deckY + 2 < WORLD_H) {
              blocks[this.blockIndex(lx, deckY + 2, lz)] = BlockId.TORCH;
              topY = deckY + 2;
            }
            // Solid vertical suspension/truss towers directly above main deep-water piers (zero floating blocks!)
            if (isPier && minH >= 8) {
              const towerTop = Math.min(WORLD_H - 2, deckY + 11);
              for (let y = deckY + 2; y < towerTop; y++) {
                blocks[this.blockIndex(lx, y, lz)] = BlockId.CYBER_WALL;
              }
              blocks[this.blockIndex(lx, towerTop, lz)] = BlockId.CRYSTAL_ORE;
              topY = towerTop;
            }
          }
        } else if (maxH > 0) {
          // REAL 3D BUILDING / SKYSCRAPER EXTRUSION!
          const startY = Math.min(WORLD_H - 3, gy + Math.max(1, minH));
          const roofY = Math.min(WORLD_H - 2, gy + maxH);
          const isEdge = city.bldgEdge[idx] === 1;

          const wallBlock =
            style === 3
              ? BlockId.CYBER_WALL
              : style === 2
              ? BlockId.SAND
              : style === 1
              ? BlockId.COBBLE
              : BlockId.STONE;

          if (isEdge || minH > 0) {
            for (let y = startY; y < roofY; y++) {
              const fy = y - gy;
              const isWindow =
                fy >= 2 &&
                fy % 2 === 0 &&
                (style === 3 ? (wx + wz) % 2 === 0 : (wx + wz) % 3 === 0);
              blocks[this.blockIndex(lx, y, lz)] = isWindow ? BlockId.GLASS : wallBlock;
            }
          }
          blocks[this.blockIndex(lx, roofY, lz)] = style === 3 ? BlockId.CYBER_WALL : BlockId.STONE;
          topY = Math.max(topY, roofY);

          if (style === 3 && isEdge && maxH >= 22 && wx % 9 === 0 && wz % 9 === 0 && roofY + 1 < WORLD_H) {
            blocks[this.blockIndex(lx, roofY + 1, lz)] = BlockId.CRYSTAL_ORE;
            topY = roofY + 1;
          }
        } else if (!inClearBox && surf === BlockId.GRASS && lx >= 2 && lx < CHUNK_SIZE - 2 && lz >= 2 && lz < CHUNK_SIZE - 2) {
          // Real park & Mount Royal forest trees!
          const r = hash2D(wx, wz, this.seed + 303);
          const treeChance = gy > CITY_SEA_Y + 6 ? 0.93 : 0.968; // denser forest on Mount Royal!
          if (r > treeChance && gy + 5 < WORLD_H) {
            for (let ty = 1; ty <= 3; ty++) blocks[this.blockIndex(lx, gy + ty, lz)] = BlockId.WOOD;
            for (let dz = -1; dz <= 1; dz++) {
              for (let dx = -1; dx <= 1; dx++) {
                blocks[this.blockIndex(lx + dx, gy + 4, lz + dz)] = BlockId.LEAVES;
              }
            }
            blocks[this.blockIndex(lx, gy + 5, lz)] = BlockId.LEAVES;
            topY = gy + 5;
          }
        }

        heightMap[lz * CHUNK_SIZE + lx] = topY;
      }
    }

    // Stamp GPS-exact 3D landmark details (boats in water basins, Eiffel lattice, Clock Tower, Ferris Wheel, Mount Royal Cross, Biosphere)
    const stamp = this.landmarks?.byChunk.get(this.chunkKey(cx, cz));
    if (stamp) {
      for (let i = 0; i < stamp.length; i += 4) {
        const lx = stamp[i];
        const y = stamp[i + 1];
        const lz = stamp[i + 2];
        const b = stamp[i + 3];
        if (y > 0 && y < WORLD_H) blocks[this.blockIndex(lx, y, lz)] = b;
      }
    }

    // Apply player edits & refresh column heightMap
    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      const wz = baseZ + lz;
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const wx = baseX + lx;
        for (let y = 1; y < WORLD_H; y++) {
          const edited = this.edits.get(this.editKey(wx, y, wz));
          if (edited !== undefined) blocks[this.blockIndex(lx, y, lz)] = edited;
        }
        let top = 0;
        for (let y = WORLD_H - 1; y >= 0; y--) {
          if (blocks[this.blockIndex(lx, y, lz)] !== BlockId.AIR) {
            top = y;
            break;
          }
        }
        heightMap[lz * CHUNK_SIZE + lx] = top;
      }
    }

    return { cx, cz, blocks, heightMap, meshDirty: true };
  }

  getBlock(tx: number, ty: number, tz: number): BlockId {
    if (ty < 0) return BlockId.BEDROCK;
    if (ty >= WORLD_H) return BlockId.AIR;
    const cx = tx >> 4;
    const cz = tz >> 4;
    const lx = tx & 15;
    const lz = tz & 15;
    const ch = this.getChunk(cx, cz);
    return ch.blocks[(ty << 8) | (lz << 4) | lx] as BlockId;
  }

  /** Zero-allocation non-generating fast lookup */
  peekBlock(tx: number, ty: number, tz: number): BlockId {
    if (ty < 0) return BlockId.BEDROCK;
    if (ty >= WORLD_H) return BlockId.AIR;
    const ch = this.intChunks.get(this.intKey(tx >> 4, tz >> 4));
    if (!ch) return BlockId.AIR;
    return ch.blocks[(ty << 8) | ((tz & 15) << 4) | (tx & 15)] as BlockId;
  }

  peekTopY(tx: number, tz: number): number {
    const ch = this.intChunks.get(this.intKey(tx >> 4, tz >> 4));
    if (!ch) return 0;
    return ch.heightMap[((tz & 15) << 4) | (tx & 15)];
  }

  setBlock(tx: number, ty: number, tz: number, block: BlockId, recordEdit = true): void {
    if (ty <= 0 || ty >= WORLD_H) return;
    const cx = Math.floor(tx / CHUNK_SIZE);
    const cz = Math.floor(tz / CHUNK_SIZE);
    const lx = ((tx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    const lz = ((tz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    const ch = this.getChunk(cx, cz);
    ch.blocks[this.blockIndex(lx, ty, lz)] = block;
    ch.meshDirty = true;

    // Mark neighbor chunks dirty if editing on a chunk boundary
    if (lx === 0) this.markChunkDirty(cx - 1, cz);
    if (lx === CHUNK_SIZE - 1) this.markChunkDirty(cx + 1, cz);
    if (lz === 0) this.markChunkDirty(cx, cz - 1);
    if (lz === CHUNK_SIZE - 1) this.markChunkDirty(cx, cz + 1);

    let top = 0;
    for (let y = WORLD_H - 1; y >= 0; y--) {
      if (ch.blocks[this.blockIndex(lx, y, lz)] !== BlockId.AIR) {
        top = y;
        break;
      }
    }
    ch.heightMap[lz * CHUNK_SIZE + lx] = top;

    if (recordEdit) {
      this.edits.set(this.editKey(tx, ty, tz), block);
      this.dirtyForSave = true;
    }
  }

  getTopY(tx: number, tz: number): number {
    const ch = this.getChunk(tx >> 4, tz >> 4);
    return ch.heightMap[((tz & 15) << 4) | (tx & 15)];
  }

  getGroundHeight(tx: number, tz: number): number {
    const top = this.getTopY(tx, tz);
    for (let y = top; y >= 0; y--) {
      const b = this.getBlock(tx, y, tz);
      if (BLOCK_DEFS[b].solid) return y + 1;
    }
    return 1;
  }

  isSolidAt(tx: number, ty: number, tz: number): boolean {
    return BLOCK_DEFS[this.getBlock(tx, ty, tz)].solid;
  }

  /** Exact 3D Amanatides-Woo DDA Voxel Raycast returning hit block + exact face normal! */
  raycast(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    maxDist = 5.5
  ): RaycastHit | null {
    let tx = Math.floor(ox);
    let ty = Math.floor(oy);
    let tz = Math.floor(oz);

    const stepX = dx > 0 ? 1 : -1;
    const stepY = dy > 0 ? 1 : -1;
    const stepZ = dz > 0 ? 1 : -1;

    const tDeltaX = dx !== 0 ? Math.abs(1 / dx) : 1e9;
    const tDeltaY = dy !== 0 ? Math.abs(1 / dy) : 1e9;
    const tDeltaZ = dz !== 0 ? Math.abs(1 / dz) : 1e9;

    let tMaxX = dx !== 0 ? ((dx > 0 ? tx + 1 - ox : ox - tx) * tDeltaX) : 1e9;
    let tMaxY = dy !== 0 ? ((dy > 0 ? ty + 1 - oy : oy - ty) * tDeltaY) : 1e9;
    let tMaxZ = dz !== 0 ? ((dz > 0 ? tz + 1 - oz : oz - tz) * tDeltaZ) : 1e9;

    let nx = 0;
    let ny = 0;
    let nz = 0;
    let dist = 0;

    for (let i = 0; i < 48; i++) {
      if (tMaxX < tMaxY) {
        if (tMaxX < tMaxZ) {
          dist = tMaxX;
          tx += stepX;
          tMaxX += tDeltaX;
          nx = -stepX; ny = 0; nz = 0;
        } else {
          dist = tMaxZ;
          tz += stepZ;
          tMaxZ += tDeltaZ;
          nx = 0; ny = 0; nz = -stepZ;
        }
      } else {
        if (tMaxY < tMaxZ) {
          dist = tMaxY;
          ty += stepY;
          tMaxY += tDeltaY;
          nx = 0; ny = -stepY; nz = 0;
        } else {
          dist = tMaxZ;
          tz += stepZ;
          tMaxZ += tDeltaZ;
          nx = 0; ny = 0; nz = -stepZ;
        }
      }

      if (dist > maxDist) return null;
      if (ty < 0 || ty >= WORLD_H) continue;

      const b = this.getBlock(tx, ty, tz);
      if (b !== BlockId.AIR && b !== BlockId.WATER) {
        return { tx, ty, tz, nx, ny, nz, dist };
      }
    }
    return null;
  }

  pruneFarChunks(centerX: number, centerZ: number, keepRadius = 7, onEvict?: (key: string) => void): void {
    const pcx = Math.floor(centerX) >> 4;
    const pcz = Math.floor(centerZ) >> 4;
    for (const [key, ch] of this.chunks) {
      if (Math.abs(ch.cx - pcx) > keepRadius || Math.abs(ch.cz - pcz) > keepRadius) {
        this.chunks.delete(key);
        this.intChunks.delete(this.intKey(ch.cx, ch.cz));
        onEvict?.(key);
      }
    }
  }

  serializeEdits(): [string, number][] {
    return Array.from(this.edits.entries());
  }

  loadEdits(entries: [string, number][]): void {
    this.edits.clear();
    this.chunks.clear();
    this.intChunks.clear();
    for (const [k, v] of entries) {
      this.edits.set(k, v as BlockId);
    }
  }
}
