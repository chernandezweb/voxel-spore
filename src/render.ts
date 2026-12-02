// VOXEL-SPORE // Ultra-Optimized 2.5D Pixel-Art Voxel Renderer
// Renders onto a crisp low-res pixel framebuffer scaled nearest-neighbor to viewport.
// ZERO ctx.shadowBlur, ZERO ctx.filter -> 60-144 FPS on desktop & mobile!
import { BLOCK_DEFS, BlockId, DroppedItem, MobEntity } from './types';
import { getDirectionalFrame, getVoxelAtlas, TILE_D, TILE_W, Z_STEP } from './pixelArt';
import { WORLD_H } from './world';
import type { VoxelEngine } from './engine';

type Ctx = CanvasRenderingContext2D;

interface LightSource {
  px: number;
  py: number;
  r: number;
}

// Reusable half-res offscreen lighting canvas (zero per-frame allocation)
let lightCanvas: HTMLCanvasElement | null = null;
let lightCtx: Ctx | null = null;

function ensureLightCanvas(w: number, h: number): Ctx {
  const lw = Math.max(1, w >> 1);
  const lh = Math.max(1, h >> 1);
  if (!lightCanvas) {
    lightCanvas = document.createElement('canvas');
    lightCtx = lightCanvas.getContext('2d')!;
  }
  if (lightCanvas.width !== lw || lightCanvas.height !== lh) {
    lightCanvas.width = lw;
    lightCanvas.height = lh;
  }
  return lightCtx!;
}

/** Signature Cyber-Spore 207 checkerboard dithered ground shadow */
function drawDitherShadow(ctx: Ctx, cx: number, cy: number, rx: number, ry: number) {
  ctx.fillStyle = 'rgba(6, 10, 18, 0.52)';
  const rxi = Math.max(2, Math.round(rx));
  const ryi = Math.max(1, Math.round(ry));
  for (let dy = -ryi; dy <= ryi; dy++) {
    const ny = dy / (ryi + 0.5);
    const halfSpan = Math.floor(rxi * Math.sqrt(Math.max(0, 1 - ny * ny)));
    const py = cy + dy;
    if (halfSpan > 1) {
      ctx.fillRect(cx - halfSpan + 1, py, (halfSpan - 1) * 2, 1);
    }
    if (((cx + halfSpan + py) & 1) === 0) {
      ctx.fillRect(cx - halfSpan, py, 1, 1);
      ctx.fillRect(cx + halfSpan, py, 1, 1);
    }
  }
}

export function renderVoxelGame(e: VoxelEngine): void {
  const ctx = e.ctx;
  const pw = e.pixelW;
  const ph = e.pixelH;
  const atlas = getVoxelAtlas();

  ctx.imageSmoothingEnabled = false;

  // Sky / void backdrop tinted by day-night cycle
  const night = e.getNightFactor(); // 0 = bright day, 1 = deep cyber-night
  ctx.fillStyle = night > 0.55 ? '#070b14' : '#0b1324';
  ctx.fillRect(0, 0, pw, ph);

  const shakeX = Math.round(e.shakeOffsetX);
  const shakeY = Math.round(e.shakeOffsetY);
  const camPxX = Math.round(e.camX * TILE_W - pw * 0.5) - shakeX;
  const camPxY = Math.round(e.camY * TILE_D - e.camZ * Z_STEP - ph * 0.5) - shakeY;

  const toPx = (wx: number) => Math.round(wx * TILE_W) - camPxX;
  const toPy = (wy: number, wz: number) => Math.round(wy * TILE_D - wz * Z_STEP) - camPxY;

  // Strict Viewport Frustum Bounds (with Z-height padding)
  const minTx = Math.floor((camPxX - TILE_W) / TILE_W);
  const maxTx = Math.ceil((camPxX + pw + TILE_W) / TILE_W);
  const minTy = Math.floor((camPxY - TILE_D * 2) / TILE_D);
  const maxTy = Math.ceil((camPxY + ph + WORLD_H * Z_STEP + TILE_D) / TILE_D);

  // Bucket dynamic entities by integer row `Math.floor(y)` for exact 2.5D occlusion!
  const rowMobs = new Map<number, MobEntity[]>();
  for (const m of e.mobs) {
    const ry = Math.floor(m.y);
    if (ry < minTy - 2 || ry > maxTy + 2) continue;
    let list = rowMobs.get(ry);
    if (!list) { list = []; rowMobs.set(ry, list); }
    list.push(m);
  }

  const rowDrops = new Map<number, DroppedItem[]>();
  for (const d of e.drops) {
    const ry = Math.floor(d.y);
    if (ry < minTy - 2 || ry > maxTy + 2) continue;
    let list = rowDrops.get(ry);
    if (!list) { list = []; rowDrops.set(ry, list); }
    list.push(d);
  }

  const playerRow = Math.floor(e.player.y);
  const lights: LightSource[] = [];
  const t = e.globalTime;

  // 1. Row-by-Row Back-to-Front 2.5D Voxel + Entity Pass
  for (let ty = minTy; ty <= maxTy; ty++) {
    for (let tx = minTx; tx <= maxTx; tx++) {
      const topZ = e.world.getTopZ(tx, ty);
      const baseX = tx * TILE_W - camPxX;
      if (baseX + TILE_W < 0 || baseX > pw) continue;

      // Determine lowest visible z in this column (cull buried blocks!)
      const frontTopZ = e.world.getTopZ(tx, ty + 1);
      const startZ = Math.max(0, Math.min(topZ, frontTopZ) - 1);

      for (let z = startZ; z <= topZ; z++) {
        const b = e.world.getBlock(tx, ty, z);
        if (b === BlockId.AIR) continue;

        const above = z + 1 < WORLD_H ? e.world.getBlock(tx, ty, z + 1) : BlockId.AIR;
        const front = e.world.getBlock(tx, ty + 1, z);
        const aboveOpaque = above !== BlockId.AIR && !BLOCK_DEFS[above].transparent;
        const frontOpaque = front !== BlockId.AIR && !BLOCK_DEFS[front].transparent;

        // Hidden-block culling: completely surrounded on top and front
        if (aboveOpaque && frontOpaque) continue;

        const sy = ty * TILE_D - z * Z_STEP - camPxY;
        if (sy > ph + 4 || sy + TILE_D + Z_STEP < -4) continue;

        if (b === BlockId.TORCH) {
          // Draw 3D sprite-stacked Cyber Torch!
          const spr = atlas.torch;
          const cx = baseX + (TILE_W >> 1);
          const cy = sy + TILE_D - 2;
          ctx.drawImage(spr.canvas, Math.round(cx - spr.pivotX), Math.round(cy - spr.pivotY));
          // Flickering pixel ember
          if (Math.floor(t * 10 + tx * 3 + ty * 7) % 2 === 0) {
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(cx - 1, cy - 11, 2, 2);
          }
          if (night > 0.08) {
            lights.push({ px: cx, py: cy - 6, r: 54 });
          }
          continue;
        }

        const bSpr = atlas.blocks[b];
        if (!bSpr) continue;

        if (frontOpaque && !BLOCK_DEFS[b].transparent) {
          ctx.drawImage(bSpr.topOnly, baseX, sy);
        } else {
          ctx.drawImage(bSpr.full, baseX, sy);
        }

        // Animated water shimmer pixels
        if (b === BlockId.WATER) {
          const waveShift = Math.floor(t * 4 + tx + ty) % 8;
          ctx.fillStyle = 'rgba(180, 245, 255, 0.55)';
          ctx.fillRect(baseX + 2 + waveShift, sy + 4, 4, 1);
          ctx.fillRect(baseX + ((10 - waveShift + 8) % 12), sy + 8, 3, 1);
        }

        // Crisp 2.5D Contact Ambient Occlusion when a taller block sits behind (ty - 1) or left (tx - 1)
        if (!aboveOpaque && b !== BlockId.WATER) {
          const backSolid = e.world.isSolidAt(tx, ty - 1, z + 1);
          const leftSolid = e.world.isSolidAt(tx - 1, ty, z + 1);
          if (backSolid) {
            ctx.fillStyle = 'rgba(6, 10, 20, 0.36)';
            ctx.fillRect(baseX, sy, TILE_W, 3);
          }
          if (leftSolid) {
            ctx.fillStyle = 'rgba(6, 10, 20, 0.24)';
            ctx.fillRect(baseX, sy, 2, TILE_D);
          }
        }

        // Collect emissive block lights at night
        const def = BLOCK_DEFS[b];
        if (night > 0.08 && def.emissive && def.lightRadius) {
          lights.push({
            px: baseX + (TILE_W >> 1),
            py: sy + (TILE_D >> 1),
            r: Math.round(def.lightRadius * 8),
          });
        }

        // Mining crack overlay if this exact voxel is being mined
        if (e.mining.active && e.mining.tx === tx && e.mining.ty === ty && e.mining.tz === z) {
          const stage = Math.min(3, Math.floor(e.mining.progress * 4));
          ctx.drawImage(atlas.cracks[stage], baseX, sy);
        }

        // Targeted block highlight wireframe
        if (e.target && e.target.tx === tx && e.target.ty === ty && e.target.tz === z) {
          const pulse = Math.floor(t * 8) % 2 === 0;
          ctx.fillStyle = e.buildMode === 'place' ? (pulse ? '#38e8ff' : '#22e58a') : (pulse ? '#ffe066' : '#ffffff');
          // Top plate crisp 1px wireframe
          ctx.fillRect(baseX, sy, TILE_W, 1);
          ctx.fillRect(baseX, sy + TILE_D - 1, TILE_W, 1);
          ctx.fillRect(baseX, sy, 1, TILE_D);
          ctx.fillRect(baseX + TILE_W - 1, sy, 1, TILE_D);
        }
      }
    }

    // Draw Dropped Item Cubes on this row
    const drops = rowDrops.get(ty);
    if (drops) {
      for (const d of drops) {
        const dx = toPx(d.x);
        const groundY = toPy(d.y, d.z);
        const bob = Math.round(Math.sin(t * 5 + d.id) * 2.5);
        drawDitherShadow(ctx, dx, groundY + 1, 4, 2);
        const bSpr = atlas.blocks[d.block];
        if (bSpr) {
          ctx.drawImage(bSpr.full, dx - 4, groundY - 8 + bob, 8, 11);
        }
      }
    }

    // Draw Mobs on this row
    const mobs = rowMobs.get(ty);
    if (mobs) {
      for (const m of mobs) {
        const mx = toPx(m.x);
        const my = toPy(m.y, m.z);
        const set = m.kind === 'slime' ? atlas.slime : m.kind === 'golem' ? atlas.golem : atlas.sporeling;
        const spr = getDirectionalFrame(set, m.facing);
        const img = m.hitFlash > 0 ? spr.flashCanvas : spr.canvas;
        const hop = Math.round(Math.abs(Math.sin(m.hopPhase)) * 3);
        const sr = m.kind === 'golem' ? 8 : 6;
        drawDitherShadow(ctx, mx, my + 1, sr, Math.max(3, sr - 2));
        ctx.drawImage(img, Math.round(mx - spr.pivotX), Math.round(my - spr.pivotY - hop));

        // Tiny HP bar when damaged
        if (m.hp < m.maxHp) {
          const bw = 12;
          const bx = mx - 6;
          const by = my - spr.pivotY - hop - 4;
          ctx.fillStyle = '#090d17';
          ctx.fillRect(bx - 1, by - 1, bw + 2, 4);
          ctx.fillStyle = '#ff4466';
          ctx.fillRect(bx, by, Math.max(1, Math.round((m.hp / m.maxHp) * bw)), 2);
        }
        if (night > 0.08 && m.kind === 'sporeling') {
          lights.push({ px: mx, py: my - 6, r: 22 });
        }
      }
    }

    // Draw Player on their row
    if (ty === playerRow) {
      const p = e.player;
      const px = toPx(p.x);
      const py = toPy(p.y, p.z);
      const groundZ = e.world.getGroundHeight(Math.floor(p.x), Math.floor(p.y));
      const shadowY = toPy(p.y, groundZ);
      const airLift = Math.max(0, p.z - groundZ);
      drawDitherShadow(ctx, px, shadowY + 2, Math.max(4, 7 - airLift), Math.max(2, 4 - Math.floor(airLift * 0.5)));

      const spr = getDirectionalFrame(atlas.player, p.facing);
      const bob = p.onGround ? Math.round(Math.abs(Math.sin(p.walkPhase)) * 2) : 0;
      const swingShift = p.swingPhase > 0 ? Math.round(Math.sin(p.swingPhase * Math.PI) * 2) : 0;
      const blink = p.invuln > 0 && Math.floor(t * 20) % 2 === 0;
      if (!blink) {
        ctx.drawImage(
          spr.canvas,
          Math.round(px - spr.pivotX + Math.cos(p.facing) * swingShift),
          Math.round(py - spr.pivotY - bob + Math.sin(p.facing) * swingShift * 0.5)
        );
      }

      // Player visor lantern light at night
      if (night > 0.08) {
        lights.push({ px, py: py - 8, r: 46 });
      }
    }
  }

  // 2. Placement Ghost Preview (when Place mode is active or holding a block)
  if (e.placeTarget && e.buildMode === 'place') {
    const gx = e.placeTarget.tx * TILE_W - camPxX;
    const gy = e.placeTarget.ty * TILE_D - e.placeTarget.tz * Z_STEP - camPxY;
    ctx.fillStyle = 'rgba(56, 232, 255, 0.25)';
    ctx.fillRect(gx, gy, TILE_W, TILE_D);
    ctx.fillStyle = '#38e8ff';
    ctx.fillRect(gx, gy, TILE_W, 1);
    ctx.fillRect(gx, gy + TILE_D - 1, TILE_W, 1);
    ctx.fillRect(gx, gy, 1, TILE_D);
    ctx.fillRect(gx + TILE_W - 1, gy, 1, TILE_D);
  }

  // 3. Crisp Pixel Particles (mining debris, splashes, explosions)
  for (const pt of e.particles) {
    const px = toPx(pt.x);
    const py = toPy(pt.y, pt.z);
    if (px < -4 || px > pw + 4 || py < -4 || py > ph + 4) continue;
    ctx.fillStyle = '#090d17';
    ctx.fillRect(px - 1, py - 1, pt.size + 1, pt.size + 1);
    ctx.fillStyle = pt.color;
    ctx.fillRect(px, py, pt.size, pt.size);
  }

  // 4. Drifting Overhead Pixel Cloud Shadows (Signature Cyber-Spore 207 atmosphere!)
  if (night < 0.7) {
    drawDriftingClouds(ctx, t, camPxX, camPxY, pw, ph, 1 - night);
  }

  // 5. Ultra-Fast Half-Res Stepped Pixel Night Lighting (ZERO shadowBlur!)
  if (night > 0.06) {
    const lctx = ensureLightCanvas(pw, ph);
    const lw = lightCanvas!.width;
    const lh = lightCanvas!.height;
    lctx.globalCompositeOperation = 'source-over';
    lctx.clearRect(0, 0, lw, lh);
    lctx.fillStyle = `rgba(6, 10, 26, ${(night * 0.74).toFixed(2)})`;
    lctx.fillRect(0, 0, lw, lh);

    // Punch out stepped retro light rings
    lctx.globalCompositeOperation = 'destination-out';
    for (const l of lights) {
      const lx = l.px >> 1;
      const ly = l.py >> 1;
      const lr = Math.max(4, l.r >> 1);
      // Outer soft step
      lctx.fillStyle = 'rgba(0,0,0,0.45)';
      lctx.beginPath();
      lctx.arc(lx, ly, lr, 0, Math.PI * 2);
      lctx.fill();
      // Mid step
      lctx.fillStyle = 'rgba(0,0,0,0.65)';
      lctx.beginPath();
      lctx.arc(lx, ly, Math.round(lr * 0.68), 0, Math.PI * 2);
      lctx.fill();
      // Bright core
      lctx.fillStyle = 'rgba(0,0,0,1)';
      lctx.beginPath();
      lctx.arc(lx, ly, Math.round(lr * 0.38), 0, Math.PI * 2);
      lctx.fill();
    }
    lctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(lightCanvas!, 0, 0, pw, ph);
  }

  // 6. Floating Pixel Feedback Text (+1 Wood, Crafted!, etc.)
  ctx.textAlign = 'center';
  ctx.font = 'bold 7px monospace';
  for (const ft of e.floatingTexts) {
    const fx = toPx(ft.x);
    const fy = toPy(ft.y, ft.z);
    ctx.globalAlpha = Math.min(1, (ft.life / ft.maxLife) * 1.8);
    ctx.fillStyle = '#060911';
    ctx.fillText(ft.text, fx + 1, fy + 1);
    ctx.fillStyle = ft.color;
    ctx.fillText(ft.text, fx, fy);
  }
  ctx.globalAlpha = 1;

  // 7. Crisp Pixel Minimap (top-right inside framebuffer on desktop, compact on mobile)
  drawPixelMinimap(ctx, e, pw, ph);
}

function drawDriftingClouds(
  ctx: Ctx,
  t: number,
  camPxX: number,
  camPxY: number,
  pw: number,
  ph: number,
  alphaScale: number
) {
  ctx.fillStyle = `rgba(8, 14, 28, ${(0.12 * alphaScale).toFixed(2)})`;
  const cell = 140;
  const driftX = t * 9;
  const driftY = t * 4;
  const startX = Math.floor((camPxX - driftX) / cell) * cell;
  const startY = Math.floor((camPxY - driftY) / cell) * cell;

  for (let cy = startY; cy < camPxY - driftY + ph + cell; cy += cell) {
    for (let cx = startX; cx < camPxX - driftX + pw + cell; cx += cell) {
      const h = ((cx * 73 + cy * 137) & 255);
      if (h < 145) continue;
      const sx = Math.round(cx + driftX - camPxX);
      const sy = Math.round(cy + driftY - camPxY);
      const cw = 36 + (h % 34);
      const ch = 16 + (h % 14);
      ctx.fillRect(sx, sy, cw, ch);
      ctx.fillRect(sx + 8, sy - 4, cw - 16, 4);
      ctx.fillRect(sx + 6, sy + ch, cw - 12, 4);
    }
  }
}

function drawPixelMinimap(ctx: Ctx, e: VoxelEngine, pw: number, _ph: number) {
  if (!e.running) return;
  const rad = pw < 360 ? 18 : 24;
  const size = rad * 2 + 1;
  const mx = pw - size - 8;
  const my = 40;

  // Pixel frame matching Cyber-Spore 207
  ctx.fillStyle = '#090d18';
  ctx.fillRect(mx - 2, my - 2, size + 4, size + 4);
  ctx.fillStyle = '#465d8a';
  ctx.fillRect(mx - 1, my - 1, size + 2, size + 2);
  ctx.fillStyle = '#0d1524';
  ctx.fillRect(mx, my, size, size);

  const pcx = Math.floor(e.player.x);
  const pcy = Math.floor(e.player.y);

  for (let dy = -rad; dy <= rad; dy++) {
    for (let dx = -rad; dx <= rad; dx++) {
      const tx = pcx + dx;
      const ty = pcy + dy;
      const topZ = e.world.getTopZ(tx, ty);
      const b = e.world.getBlock(tx, ty, topZ);
      ctx.fillStyle = BLOCK_DEFS[b].minimapColor;
      ctx.fillRect(mx + dx + rad, my + dy + rad, 1, 1);
    }
  }

  // Mobs on minimap
  for (const m of e.mobs) {
    const dx = Math.round(m.x - pcx);
    const dy = Math.round(m.y - pcy);
    if (Math.abs(dx) <= rad && Math.abs(dy) <= rad) {
      ctx.fillStyle = m.hostile ? '#ff4466' : '#22e58a';
      ctx.fillRect(mx + dx + rad, my + dy + rad, 1, 1);
    }
  }

  // Player dot (bright yellow with dark rim)
  ctx.fillStyle = '#090d17';
  ctx.fillRect(mx + rad - 1, my + rad - 1, 3, 3);
  ctx.fillStyle = '#ffe066';
  ctx.fillRect(mx + rad, my + rad, 1, 1);
}
