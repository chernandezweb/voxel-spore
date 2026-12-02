// VOXEL-SPORE // 2.5D Pixel-Art Sprite-Stacking Engine & Pre-Baked Voxel Block Atlas
// Same software-baking technique as Cyber-Spore 207:
// - 3D StackGrid voxel models baked at startup with directional shading, AO, 1px outline, & hit-flash
// - Pre-baked 2.5D extruded block tiles (top plate + front face + bevels + pixel textures)
// - ZERO runtime ctx.shadowBlur, ZERO ctx.filter -> 60-144 FPS on desktop & mobile!
import { BLOCK_DEFS, BlockId } from './types';

export const TILE_W = 16;   // horizontal pixels per voxel column
export const TILE_D = 12;   // vertical ground-footprint pixels per voxel row (oblique 2.5D!)
export const Z_STEP = 10;   // vertical lift pixels per Z elevation level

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

/** 3D Voxel Slice Model Builder (from Cyber-Spore 207) */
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

export interface BakedSprite {
  canvas: HTMLCanvasElement;
  flashCanvas: HTMLCanvasElement;
  pivotX: number;
  pivotY: number;
}

export interface DirectionalSpriteSet {
  angles: number;
  frames: BakedSprite[];
}

function bakeStackAngle(
  grid: StackGrid,
  angle: number,
  sliceStep = 0.85,
  addOutline = true,
  tiltY = 0.78
): BakedSprite {
  const diag = Math.ceil(Math.hypot(grid.w, grid.d)) + 4;
  const outW = diag + 2;
  const stackLift = Math.ceil(grid.h * sliceStep);
  const outH = Math.ceil(diag * tiltY) + stackLift + 4;

  const pivotX = Math.floor(outW * 0.5);
  const pivotY = outH - Math.floor(diag * tiltY * 0.5) - 2;

  const buf = new Uint32Array(outW * outH);
  const cosA = Math.cos(angle);
  const sinA = Math.sin(angle);
  const halfW = (grid.w - 1) * 0.5;
  const halfD = (grid.d - 1) * 0.5;

  for (let z = 0; z < grid.h; z++) {
    const zNorm = grid.h > 1 ? z / (grid.h - 1) : 1;
    const ao = 0.74 + zNorm * 0.34;
    const liftY = z * sliceStep;
    const sliceOffset = z * grid.d * grid.w;

    const minSy = Math.max(1, Math.floor(pivotY - liftY - diag * tiltY * 0.52));
    const maxSy = Math.min(outH - 2, Math.ceil(pivotY - liftY + diag * tiltY * 0.52));
    const minSx = Math.max(1, Math.floor(pivotX - diag * 0.52));
    const maxSx = Math.min(outW - 2, Math.ceil(pivotX + diag * 0.52));

    for (let sy = minSy; sy <= maxSy; sy++) {
      const dyScreen = (sy - (pivotY - liftY)) / tiltY;
      const rowOff = sy * outW;
      for (let sx = minSx; sx <= maxSx; sx++) {
        const dxScreen = sx - pivotX;
        const lx = dxScreen * cosA + dyScreen * sinA + halfW;
        const ly = -dxScreen * sinA + dyScreen * cosA + halfD;
        const ix = Math.round(lx);
        const iy = Math.round(ly);
        if (ix < 0 || ix >= grid.w || iy < 0 || iy >= grid.d) continue;

        const gi = sliceOffset + iy * grid.w + ix;
        const col = grid.data[gi];
        if (col === 0) continue;

        if (grid.emissive[gi]) {
          buf[rowOff + sx] = col;
        } else {
          const topEmpty = z === grid.h - 1 || grid.data[gi + grid.d * grid.w] === 0;
          const dirLight = 1.0 - (dxScreen + dyScreen) * 0.012;
          const totalShade = ao * (topEmpty ? 1.08 : 0.90) * Math.max(0.84, Math.min(1.14, dirLight));
          buf[rowOff + sx] = shade(col, totalShade);
        }
      }
    }
  }

  const outlined = new Uint32Array(buf);
  if (addOutline) {
    for (let y = 1; y < outH - 1; y++) {
      const row = y * outW;
      for (let x = 1; x < outW - 1; x++) {
        const i = row + x;
        if (buf[i] !== 0) continue;
        if (buf[i - 1] !== 0 || buf[i + 1] !== 0 || buf[i - outW] !== 0 || buf[i + outW] !== 0) {
          outlined[i] = OUTLINE_COL;
        }
      }
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(outW, outH);
  new Uint32Array(img.data.buffer).set(outlined);
  ctx.putImageData(img, 0, 0);

  const flashBuf = new Uint32Array(outW * outH);
  for (let i = 0; i < outlined.length; i++) {
    if (outlined[i] !== 0) {
      flashBuf[i] = outlined[i] === OUTLINE_COL ? OUTLINE_COL : FLASH_COL;
    }
  }
  const flashCanvas = document.createElement('canvas');
  flashCanvas.width = outW;
  flashCanvas.height = outH;
  const fctx = flashCanvas.getContext('2d')!;
  const fimg = fctx.createImageData(outW, outH);
  new Uint32Array(fimg.data.buffer).set(flashBuf);
  fctx.putImageData(fimg, 0, 0);

  return { canvas, flashCanvas, pivotX, pivotY };
}

function bakeDirectional(grid: StackGrid, angles = 16, sliceStep = 0.85): DirectionalSpriteSet {
  const frames: BakedSprite[] = [];
  for (let i = 0; i < angles; i++) {
    frames.push(bakeStackAngle(grid, (i / angles) * Math.PI * 2, sliceStep, true));
  }
  return { angles, frames };
}

export function getDirectionalFrame(set: DirectionalSpriteSet, angle: number): BakedSprite {
  const norm = ((angle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  const idx = Math.round((norm / (Math.PI * 2)) * set.angles) % set.angles;
  return set.frames[idx];
}

// ============================================================================
// 3D VOXEL ENTITY MODELS (Blocky Minecraft × Cyber-Spore 207)
// ============================================================================

function buildPlayerGrid(): StackGrid {
  const g = new StackGrid(14, 14, 16);
  const boots = hexToABGR('#1d273b');
  const pants = hexToABGR('#2e4873');
  const torso = hexToABGR('#2494b8');
  const armor = hexToABGR('#38e8ff');
  const skin = hexToABGR('#f0c094');
  const helmet = hexToABGR('#243352');
  const packCol = hexToABGR('#c98838');
  const pickShaft = hexToABGR('#8c5a32');
  const pickHead = hexToABGR('#38e8ff');

  // Boots & legs
  g.box(5, 3, 0, 8, 5, 3, boots);
  g.box(5, 8, 0, 8, 10, 3, boots);
  g.box(5, 3, 3, 8, 5, 5, pants);
  g.box(5, 8, 3, 8, 10, 5, pants);

  // Torso + Cyber chest stripe + backpack
  g.box(4, 3, 5, 9, 10, 10, torso);
  g.box(9, 5, 7, 9, 8, 8, armor, true);
  g.box(2, 4, 6, 4, 9, 10, packCol);

  // Blocky Head + Glowing Cyber Visor (+X is forward)
  g.box(4, 4, 10, 9, 9, 15, helmet);
  g.box(8, 4, 11, 9, 9, 12, skin);
  g.box(9, 4, 13, 9, 9, 14, armor, true);

  // Right arm holding Cyber Pickaxe
  g.box(7, 10, 7, 11, 12, 9, torso);
  g.box(10, 11, 6, 12, 12, 12, pickShaft);
  g.box(11, 10, 11, 13, 13, 12, pickHead, true);

  return g;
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
  // Cute pixel eyes on +X face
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

  // Creeper-like blocky legs & body
  g.box(4, 3, 0, 7, 5, 3, dark);
  g.box(4, 6, 0, 7, 8, 3, dark);
  g.box(4, 3, 3, 7, 8, 9, violet);
  // Glowing mushroom/spore cap
  g.box(2, 2, 9, 9, 9, 12, cap);
  g.box(3, 3, 12, 8, 8, 13, cap);
  g.set(4, 4, 13, spot, true);
  g.set(7, 6, 13, spot, true);
  g.set(8, 3, 11, spot, true);
  // Glowing eyes
  g.box(7, 4, 6, 7, 4, 7, eye, true);
  g.box(7, 7, 6, 7, 7, 7, eye, true);
  return g;
}

function buildGolemGrid(): StackGrid {
  const g = new StackGrid(16, 16, 16);
  const stone = hexToABGR('#5c6980');
  const dark = hexToABGR('#364054');
  const moss = hexToABGR('#3ec46d');
  const core = hexToABGR('#38e8ff');

  g.box(5, 3, 0, 10, 6, 5, dark);
  g.box(5, 9, 0, 10, 12, 5, dark);
  g.box(4, 2, 5, 11, 13, 12, stone);
  g.box(11, 6, 7, 11, 9, 10, core, true);
  g.box(5, 4, 12, 10, 11, 15, stone);
  g.box(5, 4, 15, 10, 8, 15, moss);
  g.box(10, 5, 13, 10, 6, 13, core, true);
  g.box(10, 9, 13, 10, 10, 13, core, true);
  return g;
}

function buildTorchGrid(): StackGrid {
  const g = new StackGrid(6, 6, 11);
  const wood = hexToABGR('#7a502c');
  const metal = hexToABGR('#2a3a59');
  const flame = hexToABGR('#ffe066');
  const hot = hexToABGR('#ffffff');

  g.box(2, 2, 0, 3, 3, 6, wood);
  g.box(2, 2, 6, 3, 3, 7, metal);
  g.box(2, 2, 8, 3, 3, 9, flame, true);
  g.set(2, 2, 10, hot, true);
  return g;
}

// ============================================================================
// PRE-BAKED 2.5D EXTRUDED PIXEL-ART BLOCK TILES
// ============================================================================

export interface BlockSprite {
  full: HTMLCanvasElement;     // TILE_W x (TILE_D + Z_STEP) = 16 x 22
  topOnly: HTMLCanvasElement;  // TILE_W x TILE_D = 16 x 12
  iconUrl: string;             // crisp pixel dataURL for HUD hotbar & crafting
}

function bakeBlockSprite(id: BlockId): BlockSprite {
  const def = BLOCK_DEFS[id];
  const w = TILE_W;
  const td = TILE_D;
  const fh = Z_STEP;
  const fullH = td + fh;

  const topCol = hexToABGR(def.topColor, def.transparent && id !== BlockId.LEAVES ? 190 : 255);
  const sideCol = hexToABGR(def.sideColor, def.transparent && id !== BlockId.LEAVES ? 175 : 255);
  const accCol = hexToABGR(def.accentColor || def.topColor, 255);

  const fullBuf = new Uint32Array(w * fullH);
  const topBuf = new Uint32Array(w * td);

  // 1. Render Top Plate (16 x 12)
  for (let y = 0; y < td; y++) {
    for (let x = 0; x < w; x++) {
      let c = topCol;
      const n = pxHash(x, y, id * 31 + 3);

      if (id === BlockId.GRASS || id === BlockId.SPORE_GRASS) {
        if (n > 0.72) c = accCol;
        else if (n < 0.22) c = shade(topCol, 0.88);
      } else if (id === BlockId.DIRT || id === BlockId.SAND) {
        if (n > 0.78) c = accCol;
        else if (n < 0.20) c = shade(topCol, 0.86);
      } else if (id === BlockId.STONE || id === BlockId.BEDROCK) {
        if (n > 0.76) c = shade(topCol, 1.12);
        else if (n < 0.24) c = shade(topCol, 0.82);
      } else if (id === BlockId.COBBLE) {
        const mortar = (y % 4 === 0) || ((x + (Math.floor(y / 4) % 2) * 4) % 8 === 0);
        c = mortar ? shade(sideCol, 0.78) : (n > 0.65 ? accCol : topCol);
      } else if (id === BlockId.PLANKS) {
        const seam = (y % 4 === 0);
        c = seam ? shade(sideCol, 0.78) : (n > 0.75 ? accCol : topCol);
      } else if (id === BlockId.WOOD) {
        // Tree rings on top!
        const dx = x - 7.5;
        const dy = (y - 5.5) * 1.3;
        const r = Math.hypot(dx, dy);
        if (r > 6.5) c = sideCol;
        else if (Math.floor(r) % 2 === 0) c = shade(topCol, 0.86);
      } else if (id === BlockId.LEAVES) {
        if (n > 0.74) c = accCol;
        else if (n < 0.26) c = sideCol;
      } else if (id === BlockId.COAL_ORE || id === BlockId.GOLD_ORE || id === BlockId.CRYSTAL_ORE) {
        if (n > 0.82) c = accCol;
        else if (n < 0.22) c = shade(topCol, 0.84);
      } else if (id === BlockId.CYBER_WALL) {
        // Signature Cyber-Spore 207 bunker armor plate with inner seam & bolts!
        const innerSeam = (x === 3 || x === w - 4) && y >= 2 && y <= td - 3
          || (y === 2 || y === td - 3) && x >= 3 && x <= w - 4;
        if (innerSeam) c = shade(sideCol, 0.85);
        else if ((x === 2 || x === w - 3) && (y === 1 || y === td - 2)) c = accCol;
      } else if (id === BlockId.GLASS) {
        const border = x === 0 || x === w - 1 || y === 0 || y === td - 1;
        const shine = (x + y === 6 || x + y === 7) && x > 2 && x < 9;
        c = border ? hexToABGR('#7fe3ff', 235) : shine ? hexToABGR('#ffffff', 220) : hexToABGR('#38c2e8', 110);
      } else if (id === BlockId.TNT) {
        if (y >= 4 && y <= 7) c = hexToABGR('#eef4ff', 255);
        if (y === 5 && (x === 4 || x === 5 || x === 7 || x === 8 || x === 10 || x === 11)) c = hexToABGR('#111621', 255);
      } else if (id === BlockId.WATER) {
        const wave = ((x + y * 2) % 7 === 0);
        c = wave ? hexToABGR('#56d1ff', 210) : hexToABGR('#1b8cc4', 195);
      }

      // Crisp pixel highlight bevel (top & left) & shadow bevel (bottom & right)
      if (id !== BlockId.GLASS && id !== BlockId.WATER) {
        if (y === 0 || x === 0) c = shade(c, 1.18);
        else if (y === td - 1 || x === w - 1) c = shade(c, 0.78);
      }

      fullBuf[y * w + x] = c;
      topBuf[y * w + x] = c;
    }
  }

  // 2. Render Extruded Front Face (16 x 10)
  for (let fy = 0; fy < fh; fy++) {
    const y = td + fy;
    const depthShade = 0.96 - (fy / fh) * 0.22;
    for (let x = 0; x < w; x++) {
      let c = sideCol;
      const n = pxHash(x, fy + 20, id * 53 + 11);

      if (id === BlockId.GRASS || id === BlockId.SPORE_GRASS) {
        // Lush overhanging turf fringe on top 2-3 pixels of front face
        const fringe = 2 + ((x * 5 + 3) % 2);
        if (fy < fringe) {
          c = shade(topCol, 0.92);
        } else if (n > 0.76) {
          c = shade(sideCol, 1.12);
        } else if (n < 0.24) {
          c = shade(sideCol, 0.85);
        }
      } else if (id === BlockId.WOOD) {
        c = (x % 3 === 0) ? accCol : sideCol;
      } else if (id === BlockId.PLANKS) {
        c = (fy === 4 || fy === 9) ? shade(sideCol, 0.72) : sideCol;
      } else if (id === BlockId.COBBLE) {
        const mortar = (fy === 4) || ((x + (fy >= 5 ? 4 : 0)) % 7 === 0);
        c = mortar ? shade(sideCol, 0.70) : (n > 0.7 ? accCol : sideCol);
      } else if (id === BlockId.COAL_ORE || id === BlockId.GOLD_ORE || id === BlockId.CRYSTAL_ORE) {
        if (n > 0.80) c = accCol;
        else if (n < 0.25) c = shade(sideCol, 0.84);
      } else if (id === BlockId.CYBER_WALL) {
        // Glowing Cyber-Spore LED trim across front masonry face!
        if (fy === 5 || fy === 6) {
          c = (x >= 1 && x <= w - 2) ? accCol : sideCol;
        } else if (x % 5 === 2 && fy >= 1 && fy <= 3) {
          c = shade(sideCol, 1.25);
        }
      } else if (id === BlockId.GLASS) {
        const border = x === 0 || x === w - 1 || fy === fh - 1;
        c = border ? hexToABGR('#4aa8c7', 225) : hexToABGR('#238eb5', 115);
      } else if (id === BlockId.TNT) {
        if (fy >= 3 && fy <= 6) c = hexToABGR('#eef4ff', 255);
        if (fy === 4 && (x === 3 || x === 5 || x === 8 || x === 11)) c = hexToABGR('#111621', 255);
      } else if (id === BlockId.WATER) {
        c = hexToABGR('#12618f', 190);
      } else {
        if (n > 0.75) c = shade(sideCol, 1.12);
        else if (n < 0.25) c = shade(sideCol, 0.85);
      }

      // Skip darkening emissive LEDs/crystals
      const isBrightAccent = (id === BlockId.CYBER_WALL && (fy === 5 || fy === 6)) ||
        (id === BlockId.CRYSTAL_ORE && c === accCol);
      if (!isBrightAccent && id !== BlockId.GLASS) {
        c = shade(c, depthShade);
        if (x === 0 || x === w - 1 || fy === fh - 1) {
          c = shade(c, 0.78);
        }
      }

      fullBuf[y * w + x] = c;
    }
  }

  const full = document.createElement('canvas');
  full.width = w;
  full.height = fullH;
  const fctx = full.getContext('2d')!;
  const fimg = fctx.createImageData(w, fullH);
  new Uint32Array(fimg.data.buffer).set(fullBuf);
  fctx.putImageData(fimg, 0, 0);

  const topOnly = document.createElement('canvas');
  topOnly.width = w;
  topOnly.height = td;
  const tctx = topOnly.getContext('2d')!;
  const timg = tctx.createImageData(w, td);
  new Uint32Array(timg.data.buffer).set(topBuf);
  tctx.putImageData(timg, 0, 0);

  // Create crisp 1px-outlined icon for HUD hotbar
  const icon = document.createElement('canvas');
  icon.width = w + 2;
  icon.height = fullH + 2;
  const ictx = icon.getContext('2d')!;
  ictx.fillStyle = '#090d17';
  ictx.fillRect(0, 0, w + 2, fullH + 2);
  ictx.drawImage(full, 1, 1);

  return { full, topOnly, iconUrl: icon.toDataURL() };
}

function bakeCrackStages(): HTMLCanvasElement[] {
  const stages: HTMLCanvasElement[] = [];
  for (let s = 0; s < 4; s++) {
    const c = document.createElement('canvas');
    c.width = TILE_W;
    c.height = TILE_D + Z_STEP;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#090d17';
    const lines = (s + 1) * 3;
    for (let i = 0; i < lines; i++) {
      const sx = Math.floor(pxHash(i, s, 91) * (TILE_W - 4)) + 2;
      const sy = Math.floor(pxHash(i, s, 137) * (TILE_D + Z_STEP - 4)) + 2;
      const len = 3 + s;
      for (let k = 0; k < len; k++) {
        const dx = ((i % 2 === 0 ? 1 : -1) * k) >> 1;
        const dy = k;
        ctx.fillRect(Math.max(1, Math.min(TILE_W - 2, sx + dx)), Math.max(1, Math.min(TILE_D + Z_STEP - 2, sy + dy)), 1, 1);
      }
    }
    stages.push(c);
  }
  return stages;
}

export interface VoxelAtlas {
  blocks: Record<BlockId, BlockSprite>;
  player: DirectionalSpriteSet;
  slime: DirectionalSpriteSet;
  sporeling: DirectionalSpriteSet;
  golem: DirectionalSpriteSet;
  torch: BakedSprite;
  cracks: HTMLCanvasElement[];
}

let cachedAtlas: VoxelAtlas | null = null;

export function getVoxelAtlas(): VoxelAtlas {
  if (cachedAtlas) return cachedAtlas;

  const blocks = {} as Record<BlockId, BlockSprite>;
  for (let id = 0; id <= BlockId.BEDROCK; id++) {
    if (id === BlockId.AIR) continue;
    blocks[id as BlockId] = bakeBlockSprite(id as BlockId);
  }

  // Override torch icon with its sprite-stacked 3D torch
  const torchSprite = bakeStackAngle(buildTorchGrid(), 0.4, 0.9, true, 0.78);
  const tIcon = document.createElement('canvas');
  tIcon.width = 18;
  tIcon.height = 24;
  const tctx = tIcon.getContext('2d')!;
  tctx.imageSmoothingEnabled = false;
  tctx.drawImage(torchSprite.canvas, Math.round(9 - torchSprite.pivotX), Math.round(18 - torchSprite.pivotY));
  blocks[BlockId.TORCH].iconUrl = tIcon.toDataURL();

  cachedAtlas = {
    blocks,
    player: bakeDirectional(buildPlayerGrid(), 16, 0.82),
    slime: bakeDirectional(buildSlimeGrid(), 12, 0.85),
    sporeling: bakeDirectional(buildSporelingGrid(), 12, 0.82),
    golem: bakeDirectional(buildGolemGrid(), 12, 0.85),
    torch: torchSprite,
    cracks: bakeCrackStages(),
  };
  return cachedAtlas;
}
