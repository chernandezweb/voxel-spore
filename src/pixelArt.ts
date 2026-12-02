// VOXEL-SPORE 3D // Cyber-Spore 207 Sprite-Stacking Baker & WebGL Pixel-Art Texture Atlases
// Bakes 16x16 crisp pixel block textures into a single 256x256 atlas AND
// software-bakes 3D StackGrid voxel mobs/torches into directional pixel-art billboards
// packed into a single WebGL sprite sheet (1 draw call for all 3D entities!).
import { BLOCK_DEFS, BlockId } from './types';

export const BLOCK_ATLAS_SIZE = 256; // 16x16 grid of 16x16 pixel textures
export const TEX_TILE = 16;
export const ATLAS_COLS = 16;

function pack(r: number, g: number, b: number, a = 255): number {
  return (((a & 255) << 24) | ((b & 255) << 16) | ((g & 255) << 8) | (r & 255)) >>> 0;
}

function hexToABGR(hex: string, a = 255): number {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return pack(r, g, b, a);
}

function shade(col: number, mult: number): number {
  const a = (col >>> 24) & 255;
  if (a === 0) return 0;
  const r = Math.min(255, Math.max(0, Math.round((col & 255) * mult)));
  const g = Math.min(255, Math.max(0, Math.round(((col >>> 8) & 255) * mult)));
  const b = Math.min(255, Math.max(0, Math.round(((col >>> 16) & 255) * mult)));
  return ((a << 24) | (b << 16) | (g << 8) | r) >>> 0;
}

function pxHash(x: number, y: number, s: number): number {
  let n = Math.imul(x + 17, 374761393) + Math.imul(y + 31, 668265263) + Math.imul(s + 7, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

const OUTLINE_COL = pack(10, 14, 24, 255);
const FLASH_COL = pack(255, 252, 240, 255);

/** 3D Voxel Slice Model Builder (identical to Cyber-Spore 207) */
class StackGrid {
  readonly w: number;
  readonly d: number;
  readonly h: number;
  readonly data: Uint32Array;
  readonly emissive: Uint8Array;

  constructor(w: number, d: number, h: number) {
    this.w = w;
    this.d = d;
    this.h = h;
    this.data = new Uint32Array(w * d * h);
    this.emissive = new Uint8Array(w * d * h);
  }

  private idx(x: number, y: number, z: number): number {
    return (z * this.d + y) * this.w + x;
  }

  set(x: number, y: number, z: number, col: number, glow = false): void {
    const ix = Math.round(x);
    const iy = Math.round(y);
    const iz = Math.round(z);
    if (ix < 0 || ix >= this.w || iy < 0 || iy >= this.d || iz < 0 || iz >= this.h) return;
    const i = this.idx(ix, iy, iz);
    this.data[i] = col;
    this.emissive[i] = glow ? 1 : 0;
  }

  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, col: number, glow = false): void {
    const minX = Math.max(0, Math.floor(x0));
    const maxX = Math.min(this.w - 1, Math.floor(x1));
    const minY = Math.max(0, Math.floor(y0));
    const maxY = Math.min(this.d - 1, Math.floor(y1));
    const minZ = Math.max(0, Math.floor(z0));
    const maxZ = Math.min(this.h - 1, Math.floor(z1));
    for (let z = minZ; z <= maxZ; z++) {
      for (let y = minY; y <= maxY; y++) {
        for (let x = minX; x <= maxX; x++) {
          const i = this.idx(x, y, z);
          this.data[i] = col;
          this.emissive[i] = glow ? 1 : 0;
        }
      }
    }
  }
}

export interface UVRect {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

export interface SpriteCell {
  uv: UVRect;
  flashUv: UVRect;
  aspect: number; // width / height
}

/**
 * Software-rasterizes a 3D StackGrid from a horizontal viewing angle (for 3D billboards!)
 * with directional shading, vertical AO, 1px dark retro outline, and white hit-flash.
 */
function bakeBillboardAngle(
  grid: StackGrid,
  angle: number,
  cellW = 32,
  cellH = 32
): { normal: Uint32Array; flash: Uint32Array } {
  const buf = new Uint32Array(cellW * cellH);
  const cosA = Math.cos(angle);
  const sinA = Math.sin(angle);
  const halfW = (grid.w - 1) * 0.5;
  const halfD = (grid.d - 1) * 0.5;

  const cx = cellW * 0.5;
  const baseY = cellH - 3;

  // Render voxel columns back-to-front in camera-view space (true 3D side-view sprite-stack!)
  const depthSteps = Math.ceil(Math.hypot(grid.w, grid.d)) + 2;
  const halfDepth = depthSteps * 0.5;

  for (let d = -halfDepth; d <= halfDepth; d += 0.5) {
    for (let z = 0; z < grid.h; z++) {
      const zNorm = grid.h > 1 ? z / (grid.h - 1) : 1;
      const ao = 0.72 + zNorm * 0.36;
      const sy = Math.round(baseY - z * 1.45 - d * 0.22);
      if (sy < 1 || sy >= cellH - 1) continue;

      for (let sx = 1; sx < cellW - 1; sx++) {
        const right = (sx - cx) * 0.72;
        // View basis: +d is toward camera, +right is screen-right
        const lx = d * cosA - right * sinA + halfW;
        const ly = d * sinA + right * cosA + halfD;
        const ix = Math.round(lx);
        const iy = Math.round(ly);
        if (ix < 0 || ix >= grid.w || iy < 0 || iy >= grid.d) continue;

        const gi = (z * grid.d + iy) * grid.w + ix;
        const col = grid.data[gi];
        if (col === 0) continue;

        if (grid.emissive[gi]) {
          buf[sy * cellW + sx] = col;
        } else {
          const topEmpty = z === grid.h - 1 || grid.data[gi + grid.d * grid.w] === 0;
          const dirLight = 1.0 - right * 0.02 + (topEmpty ? 0.1 : -0.05);
          buf[sy * cellW + sx] = shade(col, ao * Math.max(0.78, Math.min(1.18, dirLight)));
        }
      }
    }
  }

  // Crisp 1px dark retro outline pass (Cyber-Spore 207 signature!)
  const outlined = new Uint32Array(buf);
  for (let y = 1; y < cellH - 1; y++) {
    const row = y * cellW;
    for (let x = 1; x < cellW - 1; x++) {
      const i = row + x;
      if (buf[i] !== 0) continue;
      if (buf[i - 1] !== 0 || buf[i + 1] !== 0 || buf[i - cellW] !== 0 || buf[i + cellW] !== 0) {
        outlined[i] = OUTLINE_COL;
      }
    }
  }

  const flash = new Uint32Array(cellW * cellH);
  for (let i = 0; i < outlined.length; i++) {
    if (outlined[i] !== 0) {
      flash[i] = outlined[i] === OUTLINE_COL ? OUTLINE_COL : FLASH_COL;
    }
  }

  return { normal: outlined, flash };
}

function buildSlimeGrid(): StackGrid {
  const g = new StackGrid(12, 12, 10);
  const body = hexToABGR('#22e58a');
  const core = hexToABGR('#0e7a4b');
  const eye = hexToABGR('#090d17');
  const glow = hexToABGR('#9effcc');
  g.box(2, 2, 0, 9, 9, 7, body);
  g.box(3, 3, 7, 8, 8, 8, glow, true);
  g.box(4, 4, 2, 7, 7, 5, core);
  g.box(9, 3, 4, 9, 4, 5, eye);
  g.box(9, 7, 4, 9, 8, 5, eye);
  return g;
}

function buildSporelingGrid(): StackGrid {
  const g = new StackGrid(12, 12, 14);
  const dark = hexToABGR('#2b1947');
  const violet = hexToABGR('#884ce0');
  const cap = hexToABGR('#ff4466');
  const spot = hexToABGR('#ffe066');
  const eye = hexToABGR('#38e8ff');
  g.box(4, 3, 0, 7, 5, 3, dark);
  g.box(4, 6, 0, 7, 8, 3, dark);
  g.box(4, 3, 3, 7, 8, 9, violet);
  g.box(2, 2, 9, 9, 9, 12, cap);
  g.box(3, 3, 12, 8, 8, 13, cap);
  g.set(4, 4, 13, spot, true);
  g.set(7, 6, 13, spot, true);
  g.set(8, 3, 11, spot, true);
  g.box(7, 4, 6, 7, 4, 7, eye, true);
  g.box(7, 7, 6, 7, 7, 7, eye, true);
  return g;
}

function buildGolemGrid(): StackGrid {
  const g = new StackGrid(14, 14, 15);
  const stone = hexToABGR('#5c6980');
  const dark = hexToABGR('#364054');
  const moss = hexToABGR('#3ec46d');
  const core = hexToABGR('#38e8ff');
  g.box(4, 2, 0, 9, 5, 4, dark);
  g.box(4, 8, 0, 9, 11, 4, dark);
  g.box(3, 2, 4, 10, 11, 11, stone);
  g.box(10, 5, 6, 10, 8, 9, core, true);
  g.box(4, 4, 11, 9, 9, 14, stone);
  g.box(4, 4, 14, 9, 7, 14, moss);
  g.box(9, 4, 12, 9, 5, 12, core, true);
  g.box(9, 8, 12, 9, 9, 12, core, true);
  return g;
}

function buildTorchGrid(): StackGrid {
  const g = new StackGrid(8, 8, 13);
  const wood = hexToABGR('#7a502c');
  const metal = hexToABGR('#2a3a59');
  const flame = hexToABGR('#ffe066');
  const hot = hexToABGR('#ffffff');
  g.box(3, 3, 0, 4, 4, 8, wood);
  g.box(2, 2, 8, 5, 5, 9, metal);
  g.box(3, 3, 10, 4, 4, 11, flame, true);
  g.set(3, 3, 12, hot, true);
  return g;
}

// ============================================================================
// 16x16 PIXEL-ART BLOCK FACE BAKER (Top + Side packed into 256x256 WebGL Atlas)
// ============================================================================

function paintBlockFace(
  atlasBuf: Uint32Array,
  tileIdx: number,
  id: BlockId,
  face: 'top' | 'side'
): void {
  const def = BLOCK_DEFS[id];
  const tx = (tileIdx % ATLAS_COLS) * TEX_TILE;
  const ty = Math.floor(tileIdx / ATLAS_COLS) * TEX_TILE;

  const alpha = id === BlockId.WATER ? 195 : id === BlockId.GLASS ? 175 : 255;
  const topCol = hexToABGR(def.topColor, alpha);
  const sideCol = hexToABGR(def.sideColor, alpha);
  const accCol = hexToABGR(def.accentColor || def.topColor, 255);

  for (let y = 0; y < TEX_TILE; y++) {
    for (let x = 0; x < TEX_TILE; x++) {
      let c = face === 'top' ? topCol : sideCol;
      const n = pxHash(x, y, id * 37 + (face === 'top' ? 3 : 19));

      if (face === 'top') {
        if (id === BlockId.GRASS || id === BlockId.SPORE_GRASS) {
          const cn = pxHash(x >> 1, y >> 1, id * 17 + 5);
          if (cn > 0.74) c = shade(topCol, 1.07);
          else if (cn < 0.24) c = shade(topCol, 0.92);
          else if (id === BlockId.SPORE_GRASS && n > 0.92) c = accCol;
        } else if (id === BlockId.DIRT || id === BlockId.SAND) {
          const cn = pxHash(x >> 1, y >> 1, id * 23 + 7);
          if (cn > 0.76) c = accCol;
          else if (cn < 0.22) c = shade(topCol, 0.90);
        } else if (id === BlockId.STONE || id === BlockId.BEDROCK) {
          const cn = pxHash(x >> 1, y >> 1, id * 29 + 11);
          if (cn > 0.74) c = shade(topCol, 1.10);
          else if (cn < 0.26) c = shade(topCol, 0.86);
        } else if (id === BlockId.COBBLE) {
          const mortar = (y % 4 === 0) || ((x + (Math.floor(y / 4) % 2) * 4) % 8 === 0);
          c = mortar ? shade(sideCol, 0.78) : (n > 0.65 ? accCol : topCol);
        } else if (id === BlockId.PLANKS) {
          c = (y % 4 === 0) ? shade(sideCol, 0.78) : (n > 0.75 ? accCol : topCol);
        } else if (id === BlockId.WOOD) {
          const r = Math.hypot(x - 7.5, y - 7.5);
          if (r > 6.5) c = sideCol;
          else if (Math.floor(r) % 2 === 0) c = shade(topCol, 0.88);
        } else if (id === BlockId.LEAVES) {
          const cn = pxHash(x >> 1, y >> 1, 91);
          if (cn > 0.70) c = accCol;
          else if (cn < 0.28) c = sideCol;
        } else if (id === BlockId.COAL_ORE || id === BlockId.GOLD_ORE || id === BlockId.CRYSTAL_ORE) {
          // Chunky 2x2 ore clusters (zero single-pixel shimmer!)
          const cn = pxHash(x >> 1, y >> 1, id * 41 + 3);
          if (cn > 0.78) c = accCol;
          else if (cn < 0.24) c = shade(topCol, 0.86);
        } else if (id === BlockId.CYBER_WALL) {
          const innerSeam = ((x === 3 || x === 12) && y >= 3 && y <= 12) || ((y === 3 || y === 12) && x >= 3 && x <= 12);
          if (innerSeam) c = shade(sideCol, 0.82);
          else if ((x === 2 || x === 13) && (y === 2 || y === 13)) c = accCol;
        } else if (id === BlockId.GLASS) {
          const border = x === 0 || x === 15 || y === 0 || y === 15;
          const shine = (x + y === 7 || x + y === 8) && x > 2 && x < 10;
          c = border ? hexToABGR('#7fe3ff', 240) : shine ? hexToABGR('#ffffff', 225) : hexToABGR('#38c2e8', 95);
        } else if (id === BlockId.TNT) {
          if (y >= 5 && y <= 10) c = hexToABGR('#eef4ff', 255);
          if (y === 7 && (x === 3 || x === 4 || x === 7 || x === 8 || x === 11 || x === 12)) c = hexToABGR('#111621', 255);
        } else if (id === BlockId.WATER) {
          c = ((x + y * 2) % 7 === 0) ? hexToABGR('#56d1ff', 210) : hexToABGR('#1b8cc4', 190);
        }
      } else {
        // Side face
        if (id === BlockId.GRASS || id === BlockId.SPORE_GRASS) {
          const fringe = 3 + ((x * 5 + 3) % 3);
          const cn = pxHash(x >> 1, y >> 1, id * 19 + 9);
          if (y < fringe) c = shade(topCol, 0.96);
          else if (cn > 0.76) c = shade(sideCol, 1.10);
          else if (cn < 0.24) c = shade(sideCol, 0.88);
        } else if (id === BlockId.WOOD) {
          c = (x % 3 === 0) ? accCol : sideCol;
        } else if (id === BlockId.PLANKS) {
          c = (y % 4 === 0) ? shade(sideCol, 0.74) : sideCol;
        } else if (id === BlockId.COBBLE) {
          const mortar = (y % 4 === 0) || ((x + (Math.floor(y / 4) % 2) * 4) % 8 === 0);
          c = mortar ? shade(sideCol, 0.74) : (n > 0.7 ? accCol : sideCol);
        } else if (id === BlockId.COAL_ORE || id === BlockId.GOLD_ORE || id === BlockId.CRYSTAL_ORE) {
          const cn = pxHash(x >> 1, y >> 1, id * 43 + 7);
          if (cn > 0.78) c = accCol;
          else if (cn < 0.24) c = shade(sideCol, 0.86);
        } else if (id === BlockId.CYBER_WALL) {
          // Signature Cyber-Spore 207 glowing LED strip across bunker wall!
          if (y === 9 || y === 10) c = (x >= 1 && x <= 14) ? accCol : sideCol;
          else if (x % 5 === 2 && y >= 2 && y <= 6) c = shade(sideCol, 1.25);
        } else if (id === BlockId.GLASS) {
          const border = x === 0 || x === 15 || y === 0 || y === 15;
          const shine = (x + y === 7 || x + y === 8) && x > 2 && x < 10;
          c = border ? hexToABGR('#5ecceb', 235) : shine ? hexToABGR('#ffffff', 210) : hexToABGR('#238eb5', 95);
        } else if (id === BlockId.TNT) {
          if (y >= 5 && y <= 10) c = hexToABGR('#eef4ff', 255);
          if (y === 7 && (x === 3 || x === 5 || x === 8 || x === 11)) c = hexToABGR('#111621', 255);
        } else if (id === BlockId.WATER) {
          c = hexToABGR('#12618f', 190);
        } else {
          const cn = pxHash(x >> 1, y >> 1, id * 31 + 13);
          if (cn > 0.75) c = shade(sideCol, 1.10);
          else if (cn < 0.25) c = shade(sideCol, 0.88);
        }
      }

      // Crisp architectural bevel ONLY on crafted/built blocks (avoids grid moiré on natural grass/dirt fields!)
      const isCrafted =
        id === BlockId.PLANKS ||
        id === BlockId.COBBLE ||
        id === BlockId.CYBER_WALL ||
        id === BlockId.TNT ||
        id === BlockId.WOOD;
      if (isCrafted) {
        if (x === 0 || y === 0) c = shade(c, 1.09);
        else if (x === 15 || y === 15) c = shade(c, 0.86);
      }

      atlasBuf[(ty + y) * BLOCK_ATLAS_SIZE + (tx + x)] = c;
    }
  }
}

export interface VoxelAtlas3D {
  blockAtlasCanvas: HTMLCanvasElement;
  spriteAtlasCanvas: HTMLCanvasElement;
  blockTopUV: Record<BlockId, UVRect>;
  blockSideUV: Record<BlockId, UVRect>;
  blockIcons: Record<BlockId, string>;
  slimeFrames: SpriteCell[];
  sporelingFrames: SpriteCell[];
  golemFrames: SpriteCell[];
  torchCell: SpriteCell;
}

function tileUV(tileIdx: number): UVRect {
  const col = tileIdx % ATLAS_COLS;
  const row = Math.floor(tileIdx / ATLAS_COLS);
  const pad = 0.25 / BLOCK_ATLAS_SIZE; // prevent neighbor bleeding on mobile GPUs
  return {
    u0: (col * TEX_TILE) / BLOCK_ATLAS_SIZE + pad,
    v0: (row * TEX_TILE) / BLOCK_ATLAS_SIZE + pad,
    u1: ((col + 1) * TEX_TILE) / BLOCK_ATLAS_SIZE - pad,
    v1: ((row + 1) * TEX_TILE) / BLOCK_ATLAS_SIZE - pad,
  };
}

function makeBlockIcon(atlasCanvas: HTMLCanvasElement, topIdx: number, sideIdx: number): string {
  const c = document.createElement('canvas');
  c.width = 18;
  c.height = 24;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = '#090d17';
  ctx.fillRect(0, 0, 18, 24);
  const tx = (topIdx % ATLAS_COLS) * TEX_TILE;
  const ty = Math.floor(topIdx / ATLAS_COLS) * TEX_TILE;
  const sx = (sideIdx % ATLAS_COLS) * TEX_TILE;
  const sy = Math.floor(sideIdx / ATLAS_COLS) * TEX_TILE;
  ctx.drawImage(atlasCanvas, tx, ty, 16, 16, 1, 1, 16, 11);
  ctx.drawImage(atlasCanvas, sx, sy, 16, 16, 1, 12, 16, 11);
  return c.toDataURL();
}

let cachedAtlas3D: VoxelAtlas3D | null = null;

export function getVoxelAtlas3D(): VoxelAtlas3D {
  if (cachedAtlas3D) return cachedAtlas3D;

  // 1. Bake 256x256 Block Texture Atlas
  const blockBuf = new Uint32Array(BLOCK_ATLAS_SIZE * BLOCK_ATLAS_SIZE);
  const blockTopUV = {} as Record<BlockId, UVRect>;
  const blockSideUV = {} as Record<BlockId, UVRect>;
  const blockIcons = {} as Record<BlockId, string>;

  let nextTile = 0;
  const topTileMap = new Map<BlockId, number>();
  const sideTileMap = new Map<BlockId, number>();

  for (let id = 1; id <= BlockId.BEDROCK; id++) {
    const bid = id as BlockId;
    const tIdx = nextTile++;
    const sIdx = nextTile++;
    paintBlockFace(blockBuf, tIdx, bid, 'top');
    paintBlockFace(blockBuf, sIdx, bid, 'side');
    blockTopUV[bid] = tileUV(tIdx);
    blockSideUV[bid] = tileUV(sIdx);
    topTileMap.set(bid, tIdx);
    sideTileMap.set(bid, sIdx);
  }

  const blockAtlasCanvas = document.createElement('canvas');
  blockAtlasCanvas.width = BLOCK_ATLAS_SIZE;
  blockAtlasCanvas.height = BLOCK_ATLAS_SIZE;
  const bctx = blockAtlasCanvas.getContext('2d')!;
  const bimg = bctx.createImageData(BLOCK_ATLAS_SIZE, BLOCK_ATLAS_SIZE);
  new Uint32Array(bimg.data.buffer).set(blockBuf);
  bctx.putImageData(bimg, 0, 0);

  for (let id = 1; id <= BlockId.BEDROCK; id++) {
    const bid = id as BlockId;
    blockIcons[bid] = makeBlockIcon(blockAtlasCanvas, topTileMap.get(bid)!, sideTileMap.get(bid)!);
  }

  // 2. Bake 512x256 Directional 3D Sprite-Stacked Billboard Atlas (16x8 grid of 32x32 cells)
  const SW = 512;
  const SH = 256;
  const CELL = 32;
  const spriteBuf = new Uint32Array(SW * SH);
  let cellCursor = 0;

  const blitCell = (pixels: Uint32Array): UVRect => {
    const col = cellCursor % (SW / CELL);
    const row = Math.floor(cellCursor / (SW / CELL));
    cellCursor++;
    const ox = col * CELL;
    const oy = row * CELL;
    for (let y = 0; y < CELL; y++) {
      for (let x = 0; x < CELL; x++) {
        spriteBuf[(oy + y) * SW + (ox + x)] = pixels[y * CELL + x];
      }
    }
    const pad = 0.25 / SW;
    return {
      u0: ox / SW + pad,
      v0: oy / SH + pad,
      u1: (ox + CELL) / SW - pad,
      v1: (oy + CELL) / SH - pad,
    };
  };

  const bakeDirSet = (grid: StackGrid, angles = 12): SpriteCell[] => {
    const out: SpriteCell[] = [];
    for (let i = 0; i < angles; i++) {
      const ang = (i / angles) * Math.PI * 2;
      const { normal, flash } = bakeBillboardAngle(grid, ang, CELL, CELL);
      out.push({
        uv: blitCell(normal),
        flashUv: blitCell(flash),
        aspect: 1,
      });
    }
    return out;
  };

  const slimeFrames = bakeDirSet(buildSlimeGrid(), 12);
  const sporelingFrames = bakeDirSet(buildSporelingGrid(), 12);
  const golemFrames = bakeDirSet(buildGolemGrid(), 12);

  const torchBaked = bakeBillboardAngle(buildTorchGrid(), 0.4, CELL, CELL);
  const torchCell: SpriteCell = {
    uv: blitCell(torchBaked.normal),
    flashUv: blitCell(torchBaked.flash),
    aspect: 1,
  };

  const spriteAtlasCanvas = document.createElement('canvas');
  spriteAtlasCanvas.width = SW;
  spriteAtlasCanvas.height = SH;
  const sctx = spriteAtlasCanvas.getContext('2d')!;
  const simg = sctx.createImageData(SW, SH);
  new Uint32Array(simg.data.buffer).set(spriteBuf);
  sctx.putImageData(simg, 0, 0);

  // Override torch hotbar icon with its sprite-stacked 3D torch
  const tIcon = document.createElement('canvas');
  tIcon.width = CELL;
  tIcon.height = CELL;
  const tctx = tIcon.getContext('2d')!;
  const timg = tctx.createImageData(CELL, CELL);
  new Uint32Array(timg.data.buffer).set(torchBaked.normal);
  tctx.putImageData(timg, 0, 0);
  blockIcons[BlockId.TORCH] = tIcon.toDataURL();

  cachedAtlas3D = {
    blockAtlasCanvas,
    spriteAtlasCanvas,
    blockTopUV,
    blockSideUV,
    blockIcons,
    slimeFrames,
    sporelingFrames,
    golemFrames,
    torchCell,
  };
  return cachedAtlas3D;
}
