// VOXEL-SPORE // Ultra-Fast Chunked 2.5D Voxel World & Procedural Terrain Generator
// Flat Uint8Array storage (2.5 KB/chunk) + cached heightmaps + delta-only persistence.
import { BLOCK_DEFS, BlockId } from './types';

export const CHUNK_SIZE = 16;
export const WORLD_H = 10; // z = 0 (bedrock) .. 9 (sky build cap)
export const SEA_LEVEL = 2;

export interface Chunk {
  cx: number;
  cy: number;
  blocks: Uint8Array; // size = CHUNK_SIZE * CHUNK_SIZE * WORLD_H
  heightMap: Uint8Array; // highest non-air z per (lx, ly)
}

function hash2D(x: number, y: number, seed: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

function valueNoise2D(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = smoothstep(x - ix);
  const fy = smoothstep(y - iy);

  const v00 = hash2D(ix, iy, seed);
  const v10 = hash2D(ix + 1, iy, seed);
  const v01 = hash2D(ix, iy + 1, seed);
  const v11 = hash2D(ix + 1, iy + 1, seed);

  const a = v00 + (v10 - v00) * fx;
  const b = v01 + (v11 - v01) * fx;
  return a + (b - a) * fy;
}

function fbm2D(x: number, y: number, seed: number, octaves = 3): number {
  let val = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    val += valueNoise2D(x * freq, y * freq, seed + i * 101) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.02;
  }
  return val / norm;
}

export class VoxelWorld {
  readonly seed: number;
  private chunks = new Map<string, Chunk>();
  private edits = new Map<string, BlockId>();
  dirtyForSave = false;

  constructor(seed = 20742) {
    this.seed = seed;
  }

  private chunkKey(cx: number, cy: number): string {
    return `${cx},${cy}`;
  }

  private editKey(tx: number, ty: number, tz: number): string {
    return `${tx},${ty},${tz}`;
  }

  private blockIndex(lx: number, ly: number, z: number): number {
    return (z * CHUNK_SIZE + ly) * CHUNK_SIZE + lx;
  }

  getChunk(cx: number, cy: number): Chunk {
    const key = this.chunkKey(cx, cy);
    let ch = this.chunks.get(key);
    if (!ch) {
      ch = this.generateChunk(cx, cy);
      this.chunks.set(key, ch);
    }
    return ch;
  }

  private generateChunk(cx: number, cy: number): Chunk {
    const blocks = new Uint8Array(CHUNK_SIZE * CHUNK_SIZE * WORLD_H);
    const heightMap = new Uint8Array(CHUNK_SIZE * CHUNK_SIZE);

    const baseX = cx * CHUNK_SIZE;
    const baseY = cy * CHUNK_SIZE;

    // 1. Base terrain, biomes, water & ores
    for (let ly = 0; ly < CHUNK_SIZE; ly++) {
      const wy = baseY + ly;
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const wx = baseX + lx;

        // Keep spawn clearing gentle & walkable around (0, 0)
        const distSpawn = Math.hypot(wx, wy);
        const rawElev = fbm2D(wx * 0.045, wy * 0.045, this.seed, 3);
        const biomeVal = fbm2D(wx * 0.028 + 31.7, wy * 0.028 - 17.3, this.seed + 777, 2);
        const isSporeBiome = biomeVal > 0.64 && distSpawn > 10;

        let h = Math.round(1 + rawElev * 4.8);
        if (distSpawn < 7) {
          h = 3; // flat safe spawn plateau
        }
        h = Math.max(1, Math.min(6, h));

        // z = 0 is always bedrock
        blocks[this.blockIndex(lx, ly, 0)] = BlockId.BEDROCK;

        for (let z = 1; z <= h; z++) {
          let b: BlockId;
          if (z === h) {
            if (h <= SEA_LEVEL) {
              b = BlockId.SAND;
            } else if (h >= 5) {
              b = BlockId.STONE;
            } else if (isSporeBiome) {
              b = BlockId.SPORE_GRASS;
            } else {
              b = BlockId.GRASS;
            }
          } else if (z >= h - 1 && h <= 4) {
            b = h <= SEA_LEVEL ? BlockId.SAND : BlockId.DIRT;
          } else {
            b = BlockId.STONE;
          }

          // Sprinkle ores into stone layers & cliffs
          if (b === BlockId.STONE) {
            const r = hash2D(wx * 7 + z * 13, wy * 11 - z * 5, this.seed + 999);
            if (r > 0.945) b = BlockId.CRYSTAL_ORE;
            else if (r > 0.90) b = BlockId.GOLD_ORE;
            else if (r > 0.82) b = BlockId.COAL_ORE;
          }

          blocks[this.blockIndex(lx, ly, z)] = b;
        }

        // Fill water up to SEA_LEVEL
        if (h < SEA_LEVEL) {
          for (let z = h + 1; z <= SEA_LEVEL; z++) {
            blocks[this.blockIndex(lx, ly, z)] = BlockId.WATER;
          }
          heightMap[ly * CHUNK_SIZE + lx] = SEA_LEVEL;
        } else {
          heightMap[ly * CHUNK_SIZE + lx] = h;
        }
      }
    }

    // 2. Procedural Voxel Trees & Cyber-Crystal Spires
    for (let ly = 2; ly < CHUNK_SIZE - 2; ly++) {
      const wy = baseY + ly;
      for (let lx = 2; lx < CHUNK_SIZE - 2; lx++) {
        const wx = baseX + lx;
        if (Math.hypot(wx, wy) < 5) continue;

        const topZ = heightMap[ly * CHUNK_SIZE + lx];
        if (topZ < 3 || topZ > 4) continue;
        const surf = blocks[this.blockIndex(lx, ly, topZ)];
        if (surf !== BlockId.GRASS && surf !== BlockId.SPORE_GRASS) continue;

        const r = hash2D(wx, wy, this.seed + 555);
        if (surf === BlockId.GRASS && r > 0.968) {
          // Oak tree: 2-block trunk + 3x3 leafy crown
          const trunkH = r > 0.985 ? 3 : 2;
          for (let tz = 1; tz <= trunkH; tz++) {
            if (topZ + tz < WORLD_H) {
              blocks[this.blockIndex(lx, ly, topZ + tz)] = BlockId.WOOD;
            }
          }
          const crownZ = topZ + trunkH;
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              if (crownZ < WORLD_H) {
                if (dx !== 0 || dy !== 0) {
                  blocks[this.blockIndex(lx + dx, ly + dy, crownZ)] = BlockId.LEAVES;
                }
              }
              if (crownZ + 1 < WORLD_H && Math.abs(dx) + Math.abs(dy) <= 1) {
                blocks[this.blockIndex(lx + dx, ly + dy, crownZ + 1)] = BlockId.LEAVES;
              }
            }
          }
        } else if (surf === BlockId.SPORE_GRASS && r > 0.972) {
          // Bioluminescent Cyber-Crystal spire!
          if (topZ + 1 < WORLD_H) blocks[this.blockIndex(lx, ly, topZ + 1)] = BlockId.CRYSTAL_ORE;
          if (r > 0.986 && topZ + 2 < WORLD_H) blocks[this.blockIndex(lx, ly, topZ + 2)] = BlockId.CRYSTAL_ORE;
        }
      }
    }

    // 3. Recompute heightmap & apply any saved player edits inside this chunk
    for (let ly = 0; ly < CHUNK_SIZE; ly++) {
      const wy = baseY + ly;
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const wx = baseX + lx;
        for (let z = 0; z < WORLD_H; z++) {
          const ek = this.editKey(wx, wy, z);
          const edited = this.edits.get(ek);
          if (edited !== undefined) {
            blocks[this.blockIndex(lx, ly, z)] = edited;
          }
        }
        let top = 0;
        for (let z = WORLD_H - 1; z >= 0; z--) {
          if (blocks[this.blockIndex(lx, ly, z)] !== BlockId.AIR) {
            top = z;
            break;
          }
        }
        heightMap[ly * CHUNK_SIZE + lx] = top;
      }
    }

    return { cx, cy, blocks, heightMap };
  }

  getBlock(tx: number, ty: number, tz: number): BlockId {
    if (tz < 0) return BlockId.BEDROCK;
    if (tz >= WORLD_H) return BlockId.AIR;
    const cx = Math.floor(tx / CHUNK_SIZE);
    const cy = Math.floor(ty / CHUNK_SIZE);
    const lx = ((tx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    const ly = ((ty % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    const ch = this.getChunk(cx, cy);
    return ch.blocks[this.blockIndex(lx, ly, tz)] as BlockId;
  }

  setBlock(tx: number, ty: number, tz: number, block: BlockId, recordEdit = true): void {
    if (tz <= 0 || tz >= WORLD_H) return; // keep bedrock intact
    const cx = Math.floor(tx / CHUNK_SIZE);
    const cy = Math.floor(ty / CHUNK_SIZE);
    const lx = ((tx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    const ly = ((ty % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    const ch = this.getChunk(cx, cy);
    ch.blocks[this.blockIndex(lx, ly, tz)] = block;

    // Update column heightMap
    let top = 0;
    for (let z = WORLD_H - 1; z >= 0; z--) {
      if (ch.blocks[this.blockIndex(lx, ly, z)] !== BlockId.AIR) {
        top = z;
        break;
      }
    }
    ch.heightMap[ly * CHUNK_SIZE + lx] = top;

    if (recordEdit) {
      this.edits.set(this.editKey(tx, ty, tz), block);
      this.dirtyForSave = true;
    }
  }

  getTopZ(tx: number, ty: number): number {
    const cx = Math.floor(tx / CHUNK_SIZE);
    const cy = Math.floor(ty / CHUNK_SIZE);
    const lx = ((tx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    const ly = ((ty % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    return this.getChunk(cx, cy).heightMap[ly * CHUNK_SIZE + lx];
  }

  /** Highest solid ground elevation (player stands at topSolidZ + 1) */
  getGroundHeight(tx: number, ty: number): number {
    const top = this.getTopZ(tx, ty);
    for (let z = top; z >= 0; z--) {
      const b = this.getBlock(tx, ty, z);
      if (BLOCK_DEFS[b].solid) return z + 1;
    }
    return 1;
  }

  isSolidAt(tx: number, ty: number, tz: number): boolean {
    return BLOCK_DEFS[this.getBlock(tx, ty, tz)].solid;
  }

  /** Evict far-away chunks so mobile RAM stays tiny */
  pruneFarChunks(centerX: number, centerY: number, keepRadius = 5): void {
    const pcx = Math.floor(centerX / CHUNK_SIZE);
    const pcy = Math.floor(centerY / CHUNK_SIZE);
    for (const [key, ch] of this.chunks) {
      if (Math.abs(ch.cx - pcx) > keepRadius || Math.abs(ch.cy - pcy) > keepRadius) {
        this.chunks.delete(key);
      }
    }
  }

  serializeEdits(): [string, number][] {
    return Array.from(this.edits.entries());
  }

  loadEdits(entries: [string, number][]): void {
    this.edits.clear();
    this.chunks.clear();
    for (const [k, v] of entries) {
      this.edits.set(k, v as BlockId);
    }
  }

  get loadedChunkCount(): number {
    return this.chunks.size;
  }
}
