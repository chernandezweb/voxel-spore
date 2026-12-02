// VOXEL-SPORE // Fixed-Timestep 2.5D Voxel Sandbox Engine
import {
  BLOCK_DEFS,
  BlockId,
  CRAFT_RECIPES,
  CraftRecipe,
  DroppedItem,
  FloatingText,
  InvSlot,
  MiningState,
  MobEntity,
  Particle,
  PlayerState,
} from './types';
import { VoxelWorld, WORLD_H } from './world';
import { getVoxelAtlas, TILE_D, TILE_W, Z_STEP } from './pixelArt';
import { renderVoxelGame } from './render';
import { soundEngine } from './audio';

const SAVE_KEY = 'voxel_spore_save_v1';

export interface TargetBlock {
  tx: number;
  ty: number;
  tz: number;
}

export class VoxelEngine {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  pixelW = 480;
  pixelH = 270;
  fps = 60;

  world: VoxelWorld;
  player: PlayerState;
  mobs: MobEntity[] = [];
  drops: DroppedItem[] = [];
  particles: Particle[] = [];
  floatingTexts: FloatingText[] = [];

  camX = 0;
  camY = 0;
  camZ = 3;

  // Game-feel trauma screen shake & hit-stop (same as Cyber-Spore 207!)
  trauma = 0;
  private traumaClock = 0;
  shakeOffsetX = 0;
  shakeOffsetY = 0;
  private hitStopTimer = 0;

  // Day/Night cycle: 0..1 (0.25 = noon, 0.75 = midnight)
  dayTime = 0.22;
  daySpeed = 1 / 180; // 3 minutes per full cycle
  globalTime = 0;
  running = false;
  craftingOpen = false;
  buildMode: 'mine' | 'place' = 'mine';

  mining: MiningState = { tx: 0, ty: 0, tz: 0, progress: 0, active: false };
  target: TargetBlock | null = null;
  placeTarget: TargetBlock | null = null;

  keys = new Set<string>();
  pointer = { x: 0, y: 0, left: false, right: false, active: false };
  joy = { dx: 0, dy: 0, active: false };

  private nextId = 1;
  private lastTs = 0;
  private fpsAccum = 0;
  private fpsFrames = 0;
  private hudTimer = 0;
  private saveTimer = 4;
  private pruneTimer = 3;
  private mobSpawnTimer = 2.5;
  private placeCooldown = 0;
  private rafId = 0;

  onHudUpdate: (() => void) | null = null;
  onHotbarChange: (() => void) | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    this.world = new VoxelWorld(20742);
    this.player = this.createDefaultPlayer();
    this.loadSave();
    this.handleResize();
    getVoxelAtlas(); // Pre-bake all 3D sprites & 2.5D block tiles once!
  }

  private createDefaultPlayer(): PlayerState {
    const startZ = this.world.getGroundHeight(0, 0);
    return {
      x: 0.5,
      y: 0.5,
      z: startZ,
      vx: 0,
      vy: 0,
      vz: 0,
      facing: Math.PI * 0.5,
      onGround: true,
      inWater: false,
      hp: 100,
      maxHp: 100,
      invuln: 0,
      walkPhase: 0,
      swingPhase: 0,
      selectedSlot: 0,
      creative: false,
      hotbar: [
        { block: BlockId.PLANKS, count: 24 },
        { block: BlockId.COBBLE, count: 24 },
        { block: BlockId.CYBER_WALL, count: 16 },
        { block: BlockId.TORCH, count: 12 },
        { block: BlockId.GLASS, count: 12 },
        { block: BlockId.TNT, count: 4 },
        { block: BlockId.GRASS, count: 16 },
        null,
        null,
      ],
    };
  }

  handleResize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    // Choose crisp virtual pixel scale so voxels look chunky & legible on mobile AND desktop
    const targetScale = w < 640 ? 2.2 : w < 1024 ? 2.6 : 3.0;
    this.pixelW = Math.max(240, Math.min(600, Math.round(w / targetScale)));
    this.pixelH = Math.max(180, Math.min(420, Math.round(h / targetScale)));
    this.canvas.width = this.pixelW;
    this.canvas.height = this.pixelH;
    this.ctx.imageSmoothingEnabled = false;
  }

  start(): void {
    this.running = true;
    this.camX = this.player.x;
    this.camY = this.player.y;
    this.camZ = this.player.z;
    this.lastTs = performance.now();
    if (!this.rafId) {
      this.rafId = requestAnimationFrame(this.loop);
    }
    this.onHotbarChange?.();
    this.onHudUpdate?.();
  }

  private loop = (ts: number): void => {
    this.rafId = requestAnimationFrame(this.loop);
    const rawDt = Math.min(0.05, Math.max(0.001, (ts - this.lastTs) / 1000));
    this.lastTs = ts;

    this.fpsAccum += rawDt;
    this.fpsFrames++;
    if (this.fpsAccum >= 0.5) {
      this.fps = Math.round(this.fpsFrames / this.fpsAccum);
      this.fpsAccum = 0;
      this.fpsFrames = 0;
    }

    if (this.running) {
      this.update(rawDt);
    }
    renderVoxelGame(this);
  };

  addTrauma(amount: number): void {
    this.trauma = Math.min(1, Math.max(this.trauma, this.trauma + amount * 0.7));
  }

  getNightFactor(): number {
    // Smooth cosine curve: 0 at day (0.25), 1 at midnight (0.75)
    const v = 0.5 - 0.5 * Math.sin(this.dayTime * Math.PI * 2);
    return Math.max(0, Math.min(1, (v - 0.25) / 0.75));
  }

  getClockString(): string {
    const totalMins = Math.floor(this.dayTime * 24 * 60);
    const hrs = (Math.floor(totalMins / 60) + 6) % 24;
    const mins = totalMins % 60;
    return `${hrs.toString().padStart(2, '0')}:${mins.toString().padStart(2, '0')}`;
  }

  toggleDayNight(): void {
    this.dayTime = this.getNightFactor() > 0.4 ? 0.22 : 0.75;
    this.spawnFloatingText(this.player.x, this.player.y, this.player.z + 1.4, this.getNightFactor() > 0.4 ? 'CYBER NIGHT' : 'DAYLIGHT', '#38e8ff');
    this.onHudUpdate?.();
  }

  toggleCreative(): void {
    this.player.creative = !this.player.creative;
    if (this.player.creative) {
      this.player.hp = this.player.maxHp;
      this.player.hotbar = [
        { block: BlockId.CYBER_WALL, count: 99 },
        { block: BlockId.PLANKS, count: 99 },
        { block: BlockId.COBBLE, count: 99 },
        { block: BlockId.TORCH, count: 99 },
        { block: BlockId.GLASS, count: 99 },
        { block: BlockId.TNT, count: 99 },
        { block: BlockId.CRYSTAL_ORE, count: 99 },
        { block: BlockId.SPORE_GRASS, count: 99 },
        { block: BlockId.WOOD, count: 99 },
      ];
      this.onHotbarChange?.();
    }
    this.spawnFloatingText(this.player.x, this.player.y, this.player.z + 1.4, this.player.creative ? 'CREATIVE MODE' : 'SURVIVAL MODE', '#ffe066');
    this.onHudUpdate?.();
  }

  selectSlot(idx: number): void {
    if (idx < 0 || idx >= this.player.hotbar.length) return;
    this.player.selectedSlot = idx;
    this.onHotbarChange?.();
  }

  triggerJump(): void {
    const p = this.player;
    if (p.onGround || p.inWater) {
      p.vz = p.inWater ? 5.2 : 6.6;
      p.onGround = false;
      soundEngine.playJump();
    }
  }

  private update(dt: number): void {
    this.globalTime += dt;
    this.dayTime = (this.dayTime + dt * this.daySpeed) % 1;

    // Update trauma shake
    this.trauma = Math.max(0, this.trauma - dt * 2.4);
    this.traumaClock += dt * 32;
    const shakeMag = this.trauma * this.trauma * 7;
    this.shakeOffsetX = Math.sin(this.traumaClock * 1.3) * shakeMag;
    this.shakeOffsetY = Math.cos(this.traumaClock * 1.7) * shakeMag;

    if (this.hitStopTimer > 0) {
      this.hitStopTimer -= dt;
      return;
    }

    if (this.placeCooldown > 0) this.placeCooldown -= dt;

    this.updatePlayer(dt);
    this.updateTargeting();
    this.updateInteraction(dt);
    this.updateMobs(dt);
    this.updateDrops(dt);
    this.updateParticles(dt);

    // Smooth camera follow
    const camLerp = 1 - Math.exp(-dt * 10);
    this.camX += (this.player.x - this.camX) * camLerp;
    this.camY += (this.player.y - this.camY) * camLerp;
    this.camZ += (this.player.z - this.camZ) * (1 - Math.exp(-dt * 6));

    // Periodic chunk pruning & auto-save
    this.pruneTimer -= dt;
    if (this.pruneTimer <= 0) {
      this.pruneTimer = 3.5;
      this.world.pruneFarChunks(this.player.x, this.player.y, 5);
    }

    this.saveTimer -= dt;
    if (this.saveTimer <= 0) {
      this.saveTimer = 5;
      if (this.world.dirtyForSave) {
        this.saveGame();
        this.world.dirtyForSave = false;
      }
    }

    this.hudTimer -= dt;
    if (this.hudTimer <= 0) {
      this.hudTimer = 0.2;
      this.onHudUpdate?.();
    }
  }

  private updatePlayer(dt: number): void {
    const p = this.player;
    if (p.invuln > 0) p.invuln -= dt;
    if (p.swingPhase > 0) p.swingPhase = Math.max(0, p.swingPhase - dt * 5);

    let mx = 0;
    let my = 0;
    if (!this.craftingOpen) {
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) my -= 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) my += 1;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) mx -= 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) mx += 1;
      if (this.joy.active) {
        mx += this.joy.dx;
        my += this.joy.dy;
      }
    }

    const mag = Math.hypot(mx, my);
    if (mag > 0.05) {
      const norm = Math.min(1, mag);
      mx = (mx / mag) * norm;
      my = (my / mag) * norm;
      p.facing = Math.atan2(my, mx);
      p.walkPhase += dt * 11 * norm;
    }

    const baseSpeed = p.inWater ? 3.2 : 5.4;
    const stepX = mx * baseSpeed * dt;
    const stepY = my * baseSpeed * dt;

    // Move X with auto-step up 1-block ledges (feels SO good on mobile & desktop!)
    const nextX = p.x + stepX;
    if (this.canMoveTo(nextX, p.y, p.z)) {
      p.x = nextX;
    } else if (p.onGround && this.canMoveTo(nextX, p.y, p.z + 1)) {
      p.x = nextX;
      p.z = Math.floor(p.z) + 1;
    }

    const nextY = p.y + stepY;
    if (this.canMoveTo(p.x, nextY, p.z)) {
      p.y = nextY;
    } else if (p.onGround && this.canMoveTo(p.x, nextY, p.z + 1)) {
      p.y = nextY;
      p.z = Math.floor(p.z) + 1;
    }

    // Gravity & ground landing
    const footTx = Math.floor(p.x);
    const footTy = Math.floor(p.y);
    const groundH = this.world.getGroundHeight(footTx, footTy);
    const blockAtFeet = this.world.getBlock(footTx, footTy, Math.floor(p.z));
    p.inWater = blockAtFeet === BlockId.WATER;

    p.vz -= (p.inWater ? 9 : 19) * dt;
    p.z += p.vz * dt;

    if (p.z <= groundH) {
      p.z = groundH;
      p.vz = 0;
      p.onGround = true;
    } else {
      p.onGround = false;
    }

    if (p.z > WORLD_H + 1) p.z = WORLD_H + 1;

    // Slow natural HP regen
    if (p.hp < p.maxHp) {
      p.hp = Math.min(p.maxHp, p.hp + dt * 1.5);
    }
  }

  private canMoveTo(wx: number, wy: number, wz: number): boolean {
    const r = 0.28;
    const zCheck = Math.floor(wz + 0.05);
    const corners: [number, number][] = [
      [wx - r, wy - r],
      [wx + r, wy - r],
      [wx - r, wy + r],
      [wx + r, wy + r],
    ];
    for (const [cx, cy] of corners) {
      const tx = Math.floor(cx);
      const ty = Math.floor(cy);
      if (this.world.isSolidAt(tx, ty, zCheck)) return false;
      if (this.world.isSolidAt(tx, ty, zCheck + 1)) return false;
    }
    return true;
  }

  /** Converts screen pointer into exact 2.5D voxel under cursor/finger */
  private updateTargeting(): void {
    const p = this.player;
    const camPxX = Math.round(this.camX * TILE_W - this.pixelW * 0.5);
    const camPxY = Math.round(this.camY * TILE_D - this.camZ * Z_STEP - this.pixelH * 0.5);

    let best: TargetBlock | null = null;

    if (this.pointer.active) {
      const rect = this.canvas.getBoundingClientRect();
      const px = ((this.pointer.x - rect.left) / Math.max(1, rect.width)) * this.pixelW;
      const py = ((this.pointer.y - rect.top) / Math.max(1, rect.height)) * this.pixelH;

      // Scan columns near player (within 5 tiles) front-to-back, top-to-bottom for pixel-accurate picking!
      const ptx = Math.floor(p.x);
      const pty = Math.floor(p.y);
      const range = 5;

      outer: for (let ty = pty + range; ty >= pty - range; ty--) {
        for (let tx = ptx - range; tx <= ptx + range; tx++) {
          const bx = tx * TILE_W - camPxX;
          if (px < bx || px >= bx + TILE_W) continue;
          const topZ = this.world.getTopZ(tx, ty);
          for (let z = topZ; z >= 1; z--) {
            const b = this.world.getBlock(tx, ty, z);
            if (b === BlockId.AIR || b === BlockId.WATER) continue;
            const by = ty * TILE_D - z * Z_STEP - camPxY;
            if (py >= by && py < by + TILE_D + Z_STEP) {
              if (Math.hypot(tx + 0.5 - p.x, ty + 0.5 - p.y) <= 4.6) {
                best = { tx, ty, tz: z };
                break outer;
              }
            }
          }
        }
      }
    }

    // Fallback: target block directly in front of player (great for keyboard/gamepad/mobile!)
    if (!best) {
      const ftx = Math.floor(p.x + Math.cos(p.facing) * 1.15);
      const fty = Math.floor(p.y + Math.sin(p.facing) * 1.15);
      const topZ = this.world.getTopZ(ftx, fty);
      if (topZ >= 1) {
        best = { tx: ftx, ty: fty, tz: topZ };
      }
    }

    this.target = best;

    // Placement target sits directly on top of the targeted block (if within WORLD_H)
    if (best && best.tz + 1 < WORLD_H) {
      const ptx = best.tx;
      const pty = best.ty;
      const ptz = best.tz + 1;
      const bAbove = this.world.getBlock(ptx, pty, ptz);
      if (bAbove === BlockId.AIR || bAbove === BlockId.WATER) {
        this.placeTarget = { tx: ptx, ty: pty, tz: ptz };
      } else {
        this.placeTarget = null;
      }
    } else {
      this.placeTarget = null;
    }
  }

  private updateInteraction(dt: number): void {
    if (this.craftingOpen) {
      this.mining.active = false;
      return;
    }

    const wantMine = (this.pointer.left && this.buildMode === 'mine') || this.keys.has('KeyJ');
    const wantPlace = (this.pointer.right || (this.pointer.left && this.buildMode === 'place') || this.keys.has('KeyF'));

    // Check if clicking/tapping directly on a mob to attack it!
    if (wantMine && this.target && this.player.swingPhase <= 0.05) {
      for (const m of this.mobs) {
        const distToTarget = Math.hypot(m.x - (this.target.tx + 0.5), m.y - (this.target.ty + 0.5));
        const distToPlayer = Math.hypot(m.x - this.player.x, m.y - this.player.y);
        if (distToTarget < 1.2 && distToPlayer < 3.6) {
          this.damageMob(m, 25);
          this.player.swingPhase = 1;
          return;
        }
      }
    }

    if (wantPlace && this.placeTarget && this.placeCooldown <= 0) {
      this.tryPlaceBlock(this.placeTarget);
      this.placeCooldown = 0.22;
      this.mining.active = false;
      return;
    }

    if (wantMine && this.target) {
      const { tx, ty, tz } = this.target;
      const b = this.world.getBlock(tx, ty, tz);
      const def = BLOCK_DEFS[b];
      if (!def || def.hardness === Infinity || b === BlockId.AIR) {
        this.mining.active = false;
        return;
      }

      if (!this.mining.active || this.mining.tx !== tx || this.mining.ty !== ty || this.mining.tz !== tz) {
        this.mining = { tx, ty, tz, progress: 0, active: true };
      }

      const speed = this.player.creative ? 15 : 1 / Math.max(0.08, def.hardness);
      this.mining.progress += dt * speed;
      this.player.facing = Math.atan2(ty + 0.5 - this.player.y, tx + 0.5 - this.player.x);
      if (this.player.swingPhase <= 0.1) this.player.swingPhase = 1;

      soundEngine.playMineTick(def.sound);

      // Tiny chip particles while mining
      if (Math.random() < 0.35) {
        this.spawnBlockParticles(tx + 0.5, ty + 0.5, tz + 0.6, def.topColor, 2);
      }

      if (this.mining.progress >= 1) {
        this.breakBlock(tx, ty, tz);
        this.mining.active = false;
        this.mining.progress = 0;
      }
    } else {
      this.mining.active = false;
      this.mining.progress = 0;
    }
  }

  private breakBlock(tx: number, ty: number, tz: number): void {
    const b = this.world.getBlock(tx, ty, tz);
    if (b === BlockId.AIR || b === BlockId.BEDROCK) return;
    const def = BLOCK_DEFS[b];

    this.world.setBlock(tx, ty, tz, BlockId.AIR, true);
    this.spawnBlockParticles(tx + 0.5, ty + 0.5, tz + 0.5, def.topColor, 9);
    this.spawnBlockParticles(tx + 0.5, ty + 0.5, tz + 0.4, def.sideColor, 5);
    this.addTrauma(0.24);

    if (b === BlockId.TNT) {
      this.detonateTNT(tx, ty, tz);
      return;
    }

    soundEngine.playBreak(def.sound);

    if (def.drop !== BlockId.AIR) {
      this.drops.push({
        id: this.nextId++,
        block: def.drop,
        x: tx + 0.5,
        y: ty + 0.5,
        z: tz + 0.35,
        vx: (Math.random() - 0.5) * 1.8,
        vy: (Math.random() - 0.5) * 1.8,
        vz: 3.4,
        age: 0,
      });
    }
  }

  private detonateTNT(cx: number, cy: number, cz: number): void {
    soundEngine.playExplosion();
    this.addTrauma(0.85);
    this.hitStopTimer = 0.045;

    const r = 2;
    for (let dz = -1; dz <= 2; dz++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (dx * dx + dy * dy + dz * dz > r * r + 1) continue;
          const bx = cx + dx;
          const by = cy + dy;
          const bz = cz + dz;
          if (bz <= 0 || bz >= WORLD_H) continue;
          const nb = this.world.getBlock(bx, by, bz);
          if (nb === BlockId.AIR || nb === BlockId.BEDROCK) continue;
          if (nb === BlockId.TNT) {
            this.world.setBlock(bx, by, bz, BlockId.AIR, true);
            this.detonateTNT(bx, by, bz);
          } else {
            this.world.setBlock(bx, by, bz, BlockId.AIR, true);
            if (Math.random() < 0.45 && BLOCK_DEFS[nb].drop !== BlockId.AIR) {
              this.drops.push({
                id: this.nextId++,
                block: BLOCK_DEFS[nb].drop,
                x: bx + 0.5,
                y: by + 0.5,
                z: bz + 0.4,
                vx: (Math.random() - 0.5) * 3,
                vy: (Math.random() - 0.5) * 3,
                vz: 4.5,
                age: 0,
              });
            }
          }
        }
      }
    }

    this.spawnBlockParticles(cx + 0.5, cy + 0.5, cz + 0.5, '#ffe066', 18);
    this.spawnBlockParticles(cx + 0.5, cy + 0.5, cz + 0.5, '#ff4455', 14);
    this.spawnFloatingText(cx + 0.5, cy + 0.5, cz + 1.5, 'BOOM!', '#ffe066');
  }

  private tryPlaceBlock(t: TargetBlock): void {
    const slot = this.player.hotbar[this.player.selectedSlot];
    if (!slot || slot.count <= 0) return;

    // Prevent trapping player inside a solid block
    if (
      BLOCK_DEFS[slot.block].solid &&
      Math.floor(this.player.x) === t.tx &&
      Math.floor(this.player.y) === t.ty &&
      Math.abs(this.player.z - t.tz) < 1.1
    ) {
      return;
    }

    this.world.setBlock(t.tx, t.ty, t.tz, slot.block, true);
    this.player.swingPhase = 1;
    soundEngine.playPlace();
    this.spawnBlockParticles(t.tx + 0.5, t.ty + 0.5, t.tz + 0.5, BLOCK_DEFS[slot.block].topColor, 4);

    if (!this.player.creative) {
      slot.count--;
      if (slot.count <= 0) {
        this.player.hotbar[this.player.selectedSlot] = null;
      }
      this.onHotbarChange?.();
    }
  }

  addItem(block: BlockId, count: number): boolean {
    // Stack into existing slot first
    for (const s of this.player.hotbar) {
      if (s && s.block === block && s.count < 99) {
        s.count = Math.min(99, s.count + count);
        this.onHotbarChange?.();
        return true;
      }
    }
    // Otherwise fill first empty slot
    for (let i = 0; i < this.player.hotbar.length; i++) {
      if (!this.player.hotbar[i]) {
        this.player.hotbar[i] = { block, count: Math.min(99, count) };
        this.onHotbarChange?.();
        return true;
      }
    }
    return false;
  }

  countItem(block: BlockId): number {
    let total = 0;
    for (const s of this.player.hotbar) {
      if (s && s.block === block) total += s.count;
    }
    return total;
  }

  canCraft(recipe: CraftRecipe): boolean {
    if (this.player.creative) return true;
    return recipe.ingredients.every(ing => this.countItem(ing.block) >= ing.count);
  }

  craft(recipeId: string): boolean {
    const recipe = CRAFT_RECIPES.find(r => r.id === recipeId);
    if (!recipe || !this.canCraft(recipe)) return false;

    if (!this.player.creative) {
      for (const ing of recipe.ingredients) {
        let rem = ing.count;
        for (let i = 0; i < this.player.hotbar.length && rem > 0; i++) {
          const s = this.player.hotbar[i];
          if (s && s.block === ing.block) {
            const take = Math.min(s.count, rem);
            s.count -= take;
            rem -= take;
            if (s.count <= 0) this.player.hotbar[i] = null;
          }
        }
      }
    }

    this.addItem(recipe.result, recipe.count);
    soundEngine.playCraft();
    this.spawnFloatingText(
      this.player.x,
      this.player.y,
      this.player.z + 1.5,
      `+${recipe.count} ${BLOCK_DEFS[recipe.result].name.toUpperCase()}`,
      '#22e58a'
    );
    this.onHotbarChange?.();
    return true;
  }

  private updateMobs(dt: number): void {
    const p = this.player;
    const night = this.getNightFactor();

    // Maintain a lively but lightweight cap of 8 nearby mobs (ultra mobile-friendly!)
    this.mobSpawnTimer -= dt;
    if (this.mobSpawnTimer <= 0 && this.mobs.length < 8) {
      this.mobSpawnTimer = 3.5;
      const ang = Math.random() * Math.PI * 2;
      const dist = 9 + Math.random() * 8;
      const sx = p.x + Math.cos(ang) * dist;
      const sy = p.y + Math.sin(ang) * dist;
      const tx = Math.floor(sx);
      const ty = Math.floor(sy);
      const topZ = this.world.getTopZ(tx, ty);
      const topB = this.world.getBlock(tx, ty, topZ);
      if (topB !== BlockId.WATER && topB !== BlockId.AIR) {
        const isNightMob = night > 0.45 && Math.random() < 0.7;
        const kind: MobEntity['kind'] = isNightMob ? 'sporeling' : Math.random() < 0.25 ? 'golem' : 'slime';
        this.mobs.push({
          id: this.nextId++,
          kind,
          x: sx,
          y: sy,
          z: topZ + 1,
          vx: 0,
          vy: 0,
          vz: 0,
          facing: Math.random() * Math.PI * 2,
          hp: kind === 'golem' ? 90 : kind === 'sporeling' ? 50 : 35,
          maxHp: kind === 'golem' ? 90 : kind === 'sporeling' ? 50 : 35,
          hitFlash: 0,
          aiTimer: 1 + Math.random() * 2,
          hopPhase: Math.random() * 6,
          hostile: kind === 'sporeling',
        });
      }
    }

    for (let i = this.mobs.length - 1; i >= 0; i--) {
      const m = this.mobs[i];
      if (m.hitFlash > 0) m.hitFlash -= dt;

      const dist = Math.hypot(m.x - p.x, m.y - p.y);
      if (dist > 28) {
        this.mobs.splice(i, 1);
        continue;
      }

      m.aiTimer -= dt;
      if (m.hostile && dist < 10 && !p.creative) {
        // Chase player
        m.facing = Math.atan2(p.y - m.y, p.x - m.x);
        const spd = 2.6;
        m.vx = Math.cos(m.facing) * spd;
        m.vy = Math.sin(m.facing) * spd;
        m.hopPhase += dt * 9;
      } else if (m.aiTimer <= 0) {
        m.aiTimer = 1.5 + Math.random() * 2.5;
        if (Math.random() < 0.65) {
          m.facing = Math.random() * Math.PI * 2;
          const spd = m.kind === 'golem' ? 1.1 : 1.7;
          m.vx = Math.cos(m.facing) * spd;
          m.vy = Math.sin(m.facing) * spd;
        } else {
          m.vx = 0;
          m.vy = 0;
        }
      }

      if (Math.hypot(m.vx, m.vy) > 0.2) {
        m.hopPhase += dt * 7;
        const nx = m.x + m.vx * dt;
        const ny = m.y + m.vy * dt;
        const ntx = Math.floor(nx);
        const nty = Math.floor(ny);
        const gh = this.world.getGroundHeight(ntx, nty);
        if (Math.abs(gh - m.z) <= 1.1 && this.world.getBlock(ntx, nty, gh - 1) !== BlockId.WATER) {
          m.x = nx;
          m.y = ny;
          m.z = gh;
        } else {
          m.vx *= -0.5;
          m.vy *= -0.5;
        }
      }

      // Hostile touch damage
      if (m.hostile && !p.creative && p.invuln <= 0 && dist < 0.85 && Math.abs(m.z - p.z) < 1.2) {
        p.hp = Math.max(0, p.hp - 12);
        p.invuln = 0.85;
        this.addTrauma(0.5);
        soundEngine.playHit();
        this.spawnFloatingText(p.x, p.y, p.z + 1.5, '-12 HP', '#ff4466');
        if (p.hp <= 0) {
          // Respawn cleanly at spawn clearing
          p.hp = p.maxHp;
          p.x = 0.5;
          p.y = 0.5;
          p.z = this.world.getGroundHeight(0, 0);
          this.spawnFloatingText(p.x, p.y, p.z + 1.6, 'RESPAWNED!', '#38e8ff');
        }
      }
    }
  }

  private damageMob(m: MobEntity, dmg: number): void {
    m.hp -= dmg;
    m.hitFlash = 0.14;
    soundEngine.playHit();
    this.addTrauma(0.28);
    this.spawnBlockParticles(m.x, m.y, m.z + 0.5, m.kind === 'slime' ? '#22e58a' : '#ff4466', 6);
    this.spawnFloatingText(m.x, m.y, m.z + 1.2, `-${dmg}`, '#ffe066');

    if (m.hp <= 0) {
      const idx = this.mobs.indexOf(m);
      if (idx >= 0) this.mobs.splice(idx, 1);
      const dropBlock = m.kind === 'golem' ? BlockId.GOLD_ORE : m.kind === 'sporeling' ? BlockId.CRYSTAL_ORE : BlockId.SPORE_GRASS;
      this.drops.push({
        id: this.nextId++,
        block: dropBlock,
        x: m.x,
        y: m.y,
        z: m.z + 0.4,
        vx: (Math.random() - 0.5) * 2,
        vy: (Math.random() - 0.5) * 2,
        vz: 3.8,
        age: 0,
      });
    }
  }

  private updateDrops(dt: number): void {
    const p = this.player;
    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i];
      d.age += dt;
      if (d.age > 45) {
        this.drops.splice(i, 1);
        continue;
      }

      d.vz -= 16 * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.z += d.vz * dt;
      d.vx *= 0.9;
      d.vy *= 0.9;

      const gh = this.world.getGroundHeight(Math.floor(d.x), Math.floor(d.y));
      if (d.z < gh) {
        d.z = gh;
        d.vz = 0;
      }

      // Magnet pull toward player
      const dx = p.x - d.x;
      const dy = p.y - d.y;
      const dist = Math.hypot(dx, dy);
      if (d.age > 0.25 && dist < 2.2) {
        d.x += (dx / Math.max(0.1, dist)) * dt * 6.5;
        d.y += (dy / Math.max(0.1, dist)) * dt * 6.5;
      }
      if (d.age > 0.25 && dist < 0.65) {
        if (this.addItem(d.block, 1)) {
          soundEngine.playPickup();
          this.spawnFloatingText(d.x, d.y, d.z + 0.8, `+1 ${BLOCK_DEFS[d.block].name}`, '#38e8ff');
          this.drops.splice(i, 1);
        }
      }
    }
  }

  private spawnBlockParticles(x: number, y: number, z: number, color: string, count: number): void {
    for (let i = 0; i < count; i++) {
      if (this.particles.length > 90) this.particles.shift();
      this.particles.push({
        x,
        y,
        z,
        vx: (Math.random() - 0.5) * 4.2,
        vy: (Math.random() - 0.5) * 4.2,
        vz: 1.8 + Math.random() * 3.2,
        color,
        size: Math.random() < 0.5 ? 2 : 3,
        life: 0.35 + Math.random() * 0.25,
        maxLife: 0.6,
      });
    }
  }

  spawnFloatingText(x: number, y: number, z: number, text: string, color: string): void {
    this.floatingTexts.push({ x, y, z, text, color, life: 0.9, maxLife: 0.9 });
  }

  private updateParticles(dt: number): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.life -= dt;
      if (pt.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      pt.vz -= 14 * dt;
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.z = Math.max(0.5, pt.z + pt.vz * dt);
    }

    for (let i = this.floatingTexts.length - 1; i >= 0; i--) {
      const ft = this.floatingTexts[i];
      ft.life -= dt;
      ft.z += dt * 0.9;
      if (ft.life <= 0) this.floatingTexts.splice(i, 1);
    }
  }

  saveGame(): void {
    try {
      const data = {
        seed: this.world.seed,
        edits: this.world.serializeEdits(),
        player: {
          x: this.player.x,
          y: this.player.y,
          z: this.player.z,
          hp: this.player.hp,
          creative: this.player.creative,
          hotbar: this.player.hotbar,
        },
        dayTime: this.dayTime,
      };
      localStorage.setItem(SAVE_KEY, JSON.stringify(data));
    } catch {
      // ignore storage quota errors
    }
  }

  private loadSave(): void {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      if (data.seed && Array.isArray(data.edits)) {
        this.world = new VoxelWorld(data.seed);
        this.world.loadEdits(data.edits);
      }
      if (data.player) {
        this.player.x = data.player.x ?? 0.5;
        this.player.y = data.player.y ?? 0.5;
        this.player.z = data.player.z ?? this.world.getGroundHeight(0, 0);
        this.player.hp = data.player.hp ?? 100;
        this.player.creative = !!data.player.creative;
        if (Array.isArray(data.player.hotbar)) {
          this.player.hotbar = data.player.hotbar;
        }
      }
      if (typeof data.dayTime === 'number') this.dayTime = data.dayTime;
    } catch {
      // ignore corrupt save
    }
  }

  resetWorld(): void {
    localStorage.removeItem(SAVE_KEY);
    const newSeed = Math.floor(Math.random() * 900000) + 10000;
    this.world = new VoxelWorld(newSeed);
    this.mobs = [];
    this.drops = [];
    this.particles = [];
    this.player = this.createDefaultPlayer();
    this.camX = this.player.x;
    this.camY = this.player.y;
    this.camZ = this.player.z;
    this.dayTime = 0.22;
    this.spawnFloatingText(this.player.x, this.player.y, this.player.z + 1.5, 'NEW WORLD!', '#38e8ff');
    this.onHotbarChange?.();
    this.onHudUpdate?.();
  }
}
