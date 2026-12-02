// VOXEL-SPORE 3D // First-Person 3D Voxel Sandbox Engine
import {
  BLOCK_DEFS,
  BlockId,
  CRAFT_RECIPES,
  CraftRecipe,
  DroppedItem,
  MiningState,
  MobEntity,
  Particle,
  PlayerState,
} from './types';
import { RaycastHit, VoxelWorld, WORLD_H } from './world';
import { VoxelRenderer3D } from './renderer3d';
import { soundEngine } from './audio';
import { loadVoxelCity, VoxelCityMap } from './cityLoader';

const SAVE_KEY = 'voxel_spore_3d_save_v1';

export class VoxelEngine {
  canvas: HTMLCanvasElement;
  overlayCanvas: HTMLCanvasElement;
  overlayCtx: CanvasRenderingContext2D;
  renderer: VoxelRenderer3D;

  pixelW = 480;
  pixelH = 270;
  fps = 60;

  world: VoxelWorld;
  player: PlayerState;
  mobs: MobEntity[] = [];
  drops: DroppedItem[] = [];
  particles: Particle[] = [];

  // Game-feel trauma shake & hit-stop
  trauma = 0;
  private traumaClock = 0;
  shakeOffsetX = 0;
  shakeOffsetY = 0;
  private hitStopTimer = 0;

  // Day/Night cycle: 0..1 (0.25 = noon, 0.75 = midnight)
  dayTime = 0.22;
  daySpeed = 1 / 200;
  globalTime = 0;
  running = false;
  craftingOpen = false;
  pointerLocked = false;

  hit: RaycastHit | null = null;
  mining: MiningState = { tx: 0, ty: 0, tz: 0, progress: 0, active: false };

  keys = new Set<string>();
  actionMine = false;
  actionPlace = false;
  joy = { dx: 0, dy: 0, active: false };

  private nextId = 1;
  private lastTs = 0;
  private fpsAccum = 0;
  private fpsFrames = 0;
  private hudTimer = 0;
  private saveTimer = 5;
  private pruneTimer = 3.5;
  private mobSpawnTimer = 2.5;
  private placeCooldown = 0;
  private rafId = 0;

  onHudUpdate: (() => void) | null = null;
  onHotbarChange: (() => void) | null = null;
  onToast: ((msg: string) => void) | null = null;

  constructor(canvas: HTMLCanvasElement, overlayCanvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.overlayCanvas = overlayCanvas;
    this.overlayCtx = overlayCanvas.getContext('2d')!;
    this.renderer = new VoxelRenderer3D(canvas);
    this.world = new VoxelWorld(20742);
    this.player = this.createDefaultPlayer();
    this.loadSave();
    this.handleResize();
  }

  private createDefaultPlayer(): PlayerState {
    const startY = this.world.getGroundHeight(0, 0);
    return {
      x: 0.5,
      y: startY,
      z: 0.5,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: 0.4,
      pitch: -0.15,
      onGround: true,
      inWater: false,
      flying: false,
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
        null,
        null,
        null,
      ],
      backpack: new Array(18).fill(null),
    };
  }

  handleResize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    // Crisp 3D resolution (capped for mobile performance, eliminates sub-pixel edge flicker while keeping NEAREST pixel-art textures!)
    const maxW = w < 720 ? 720 : 1280;
    const scale = Math.min(1, maxW / Math.max(1, w));
    this.canvas.width = Math.max(320, Math.round(w * scale));
    this.canvas.height = Math.max(200, Math.round(h * scale));

    // Keep 2D crosshair & minimap overlay at crisp retro pixel scale
    const overlayScale = w < 640 ? 2.4 : 2.8;
    this.pixelW = Math.max(240, Math.min(580, Math.round(w / overlayScale)));
    this.pixelH = Math.max(180, Math.min(360, Math.round(h / overlayScale)));
    this.overlayCanvas.width = this.pixelW;
    this.overlayCanvas.height = this.pixelH;
    this.overlayCtx.imageSmoothingEnabled = false;
  }

  start(): void {
    this.running = true;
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
    } else {
      // Gentle showcase orbit on title screen
      this.globalTime += rawDt;
      this.player.yaw += rawDt * 0.14;
    }
    this.renderer.render(this);
  };

  addTrauma(amount: number): void {
    this.trauma = Math.min(1, Math.max(this.trauma, this.trauma + amount * 0.7));
  }

  rotateLook(dx: number, dy: number): void {
    this.player.yaw += dx;
    this.player.pitch = Math.max(-1.42, Math.min(1.42, this.player.pitch - dy));
  }

  getNightFactor(): number {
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
    this.onToast?.(this.getNightFactor() > 0.4 ? 'CYBER NIGHT' : 'DAYLIGHT');
    this.onHudUpdate?.();
  }

  toggleCreative(): void {
    this.player.creative = !this.player.creative;
    this.player.flying = this.player.creative;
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
    this.onToast?.(this.player.creative ? 'CREATIVE MODE (FLY ON)' : 'SURVIVAL MODE');
    this.onHudUpdate?.();
  }

  selectSlot(idx: number): void {
    if (idx < 0 || idx >= this.player.hotbar.length) return;
    this.player.selectedSlot = idx;
    this.onHotbarChange?.();
  }

  triggerJump(): void {
    const p = this.player;
    if (p.flying) {
      p.y = Math.min(WORLD_H + 2, p.y + 0.8);
      return;
    }
    if (p.onGround || p.inWater) {
      p.vy = p.inWater ? 5.2 : 7.6;
      p.onGround = false;
      soundEngine.playJump();
    }
  }

  private update(dt: number): void {
    this.globalTime += dt;
    this.dayTime = (this.dayTime + dt * this.daySpeed) % 1;

    this.trauma = Math.max(0, this.trauma - dt * 2.5);
    this.traumaClock += dt * 34;
    const shakeMag = this.trauma * this.trauma * 3;
    this.shakeOffsetX = Math.sin(this.traumaClock * 1.3) * shakeMag;
    this.shakeOffsetY = Math.cos(this.traumaClock * 1.7) * shakeMag;

    if (this.hitStopTimer > 0) {
      this.hitStopTimer -= dt;
      return;
    }

    if (this.placeCooldown > 0) this.placeCooldown -= dt;

    this.updatePlayer(dt);
    this.updateRaycast();
    this.updateInteraction(dt);
    this.updateMobs(dt);
    this.updateDrops(dt);
    this.updateParticles(dt);

    this.pruneTimer -= dt;
    if (this.pruneTimer <= 0) {
      this.pruneTimer = 4;
      this.world.pruneFarChunks(this.player.x, this.player.z, 9, key => this.renderer.evictChunk(key));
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

    let forward = 0;
    let strafe = 0;
    if (!this.craftingOpen) {
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) forward += 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) forward -= 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) strafe += 1;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) strafe -= 1;
      if (this.joy.active) {
        forward -= this.joy.dy;
        strafe += this.joy.dx;
      }
    }

    const mag = Math.hypot(forward, strafe);
    if (mag > 0.05) {
      const norm = Math.min(1, mag);
      forward = (forward / mag) * norm;
      strafe = (strafe / mag) * norm;
      p.walkPhase += dt * 10 * norm;
    }

    const sinY = Math.sin(p.yaw);
    const cosY = Math.cos(p.yaw);
    const speed = p.flying ? 7.2 : p.inWater ? 3.4 : 5.4;

    const dx = (sinY * forward + cosY * strafe) * speed * dt;
    const dz = (-cosY * forward + sinY * strafe) * speed * dt;

    // Horizontal collision with smooth 1-block auto-step!
    if (this.canStandAt(p.x + dx, p.y, p.z)) {
      p.x += dx;
    } else if (p.onGround && this.canStandAt(p.x + dx, Math.floor(p.y) + 1, p.z)) {
      p.x += dx;
      p.y = Math.floor(p.y) + 1;
    }

    if (this.canStandAt(p.x, p.y, p.z + dz)) {
      p.z += dz;
    } else if (p.onGround && this.canStandAt(p.x, Math.floor(p.y) + 1, p.z + dz)) {
      p.z += dz;
      p.y = Math.floor(p.y) + 1;
    }

    const footBlock = this.world.getBlock(Math.floor(p.x), Math.floor(p.y + 0.2), Math.floor(p.z));
    p.inWater = footBlock === BlockId.WATER;

    if (p.flying) {
      let dy = 0;
      if (this.keys.has('Space')) dy += 5.8 * dt;
      if (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')) dy -= 5.8 * dt;
      if (dy !== 0 && this.canStandAt(p.x, p.y + dy, p.z)) {
        p.y = Math.max(1, Math.min(WORLD_H + 3, p.y + dy));
      }
      p.vy = 0;
      p.onGround = false;
    } else {
      if (this.keys.has('Space') && (p.onGround || p.inWater)) {
        this.triggerJump();
      }
      p.vy -= (p.inWater ? 11 : 22) * dt;
      const nextY = p.y + p.vy * dt;
      if (p.vy <= 0) {
        if (!this.canStandAt(p.x, nextY, p.z)) {
          // Land cleanly on top surface of the solid block beneath feet
          p.y = Math.floor(nextY) + 1;
          p.vy = 0;
          p.onGround = true;
        } else {
          p.y = nextY;
          p.onGround = false;
        }
      } else {
        if (!this.canStandAt(p.x, nextY, p.z)) {
          p.vy = 0;
        } else {
          p.y = nextY;
        }
        p.onGround = false;
      }
    }

    if (p.y < 1) {
      p.y = this.world.getGroundHeight(Math.floor(p.x), Math.floor(p.z));
      p.vy = 0;
    }

    if (p.hp < p.maxHp) {
      p.hp = Math.min(p.maxHp, p.hp + dt * 1.5);
    }
  }

  private canStandAt(wx: number, wy: number, wz: number): boolean {
    const r = 0.28;
    const minY = Math.floor(wy);
    const maxY = Math.floor(wy + 1.68);
    const corners: [number, number][] = [
      [wx - r, wz - r],
      [wx + r, wz - r],
      [wx - r, wz + r],
      [wx + r, wz + r],
    ];
    for (let y = minY; y <= maxY; y++) {
      for (const [cx, cz] of corners) {
        if (this.world.isSolidAt(Math.floor(cx), y, Math.floor(cz))) {
          return false;
        }
      }
    }
    return true;
  }

  private updateRaycast(): void {
    const p = this.player;
    const eyeX = p.x;
    const eyeY = p.y + 1.52;
    const eyeZ = p.z;
    const cp = Math.cos(p.pitch);
    const dx = Math.sin(p.yaw) * cp;
    const dy = Math.sin(p.pitch);
    const dz = -Math.cos(p.yaw) * cp;
    this.hit = this.world.raycast(eyeX, eyeY, eyeZ, dx, dy, dz, 5.5);
  }

  private updateInteraction(dt: number): void {
    if (this.craftingOpen) {
      this.mining.active = false;
      return;
    }

    const wantMine = this.actionMine || this.keys.has('KeyJ');
    const wantPlace = this.actionPlace || this.keys.has('KeyF');

    // Exact 3D Ray-vs-AABB hit check against mobs (reliable from any angle & distance!)
    if (wantMine && this.player.swingPhase <= 0.05) {
      const p = this.player;
      const ox = p.x;
      const oy = p.y + 1.52;
      const oz = p.z;
      const cp = Math.cos(p.pitch);
      const fx = Math.sin(p.yaw) * cp;
      const fy = Math.sin(p.pitch);
      const fz = -Math.cos(p.yaw) * cp;

      let closestMob: MobEntity | null = null;
      let closestDist = 4.6;

      for (const m of this.mobs) {
        const halfW = m.kind === 'golem' ? 0.72 : 0.56;
        const height = m.kind === 'golem' ? 1.95 : m.kind === 'sporeling' ? 1.35 : 0.95;

        // Slab Ray-AABB intersection
        const invX = fx !== 0 ? 1 / fx : 1e9;
        const invY = fy !== 0 ? 1 / fy : 1e9;
        const invZ = fz !== 0 ? 1 / fz : 1e9;

        const tx1 = (m.x - halfW - ox) * invX;
        const tx2 = (m.x + halfW - ox) * invX;
        let tmin = Math.min(tx1, tx2);
        let tmax = Math.max(tx1, tx2);

        const ty1 = (m.y - 0.1 - oy) * invY;
        const ty2 = (m.y + height - oy) * invY;
        tmin = Math.max(tmin, Math.min(ty1, ty2));
        tmax = Math.min(tmax, Math.max(ty1, ty2));

        const tz1 = (m.z - halfW - oz) * invZ;
        const tz2 = (m.z + halfW - oz) * invZ;
        tmin = Math.max(tmin, Math.min(tz1, tz2));
        tmax = Math.min(tmax, Math.max(tz1, tz2));

        if (tmax >= Math.max(0, tmin) && tmin < closestDist) {
          closestDist = Math.max(0, tmin);
          closestMob = m;
        }
      }

      if (closestMob) {
        this.damageMob(closestMob, 25);
        p.swingPhase = 1;
        this.mining.active = false;
        return;
      }
    }

    // Place block on the EXACT aimed 3D face (hit + normal)!
    if (wantPlace && this.hit && this.placeCooldown <= 0) {
      this.tryPlaceBlock(this.hit);
      this.placeCooldown = 0.22;
      this.mining.active = false;
      return;
    }

    if (wantMine && this.hit) {
      const { tx, ty, tz } = this.hit;
      const b = this.world.getBlock(tx, ty, tz);
      const def = BLOCK_DEFS[b];
      if (!def || def.hardness === Infinity || b === BlockId.AIR) {
        this.mining.active = false;
        return;
      }

      if (!this.mining.active || this.mining.tx !== tx || this.mining.ty !== ty || this.mining.tz !== tz) {
        this.mining = { tx, ty, tz, progress: 0, active: true };
      }

      const speed = this.player.creative ? 18 : 1 / Math.max(0.08, def.hardness);
      this.mining.progress += dt * speed;
      if (this.player.swingPhase <= 0.05) this.player.swingPhase = 1;
      soundEngine.playMineTick(def.sound);

      if (Math.random() < 0.35) {
        this.spawnBlockParticles(tx + 0.5, ty + 0.5, tz + 0.5, def.topColor, 2);
      }

      if (this.mining.progress >= 1) {
        this.breakBlock(tx, ty, tz);
        this.mining.active = false;
        this.mining.progress = 0;
      }
    } else {
      // Still swing the hand/pickaxe when clicking in air!
      if (wantMine && this.player.swingPhase <= 0.05) {
        this.player.swingPhase = 1;
      }
      this.mining.active = false;
      this.mining.progress = 0;
    }
  }

  private breakBlock(tx: number, ty: number, tz: number): void {
    const b = this.world.getBlock(tx, ty, tz);
    if (b === BlockId.AIR || b === BlockId.BEDROCK) return;
    const def = BLOCK_DEFS[b];

    this.world.setBlock(tx, ty, tz, BlockId.AIR, true);
    this.spawnBlockParticles(tx + 0.5, ty + 0.5, tz + 0.5, def.topColor, 8);
    this.addTrauma(0.24);

    if (b === BlockId.TNT) {
      this.detonateTNT(tx, ty, tz);
      return;
    }

    soundEngine.playBreak(def.sound);

    // Don't clutter ground with drops in Creative mode (just like Minecraft!)
    if (!this.player.creative && def.drop !== BlockId.AIR) {
      this.drops.push({
        id: this.nextId++,
        block: def.drop,
        x: tx + 0.5,
        y: ty + 0.3,
        z: tz + 0.5,
        vx: (Math.random() - 0.5) * 1.6,
        vy: 3.2,
        vz: (Math.random() - 0.5) * 1.6,
        age: 0,
      });
    }
  }

  private detonateTNT(cx: number, cy: number, cz: number): void {
    soundEngine.playExplosion();
    this.addTrauma(0.85);
    this.hitStopTimer = 0.045;

    const r = 2;
    for (let dy = -r; dy <= r; dy++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (dx * dx + dy * dy + dz * dz > r * r + 1) continue;
          const bx = cx + dx;
          const by = cy + dy;
          const bz = cz + dz;
          if (by <= 0 || by >= WORLD_H) continue;
          const nb = this.world.getBlock(bx, by, bz);
          if (nb === BlockId.AIR || nb === BlockId.BEDROCK) continue;
          if (nb === BlockId.TNT) {
            this.world.setBlock(bx, by, bz, BlockId.AIR, true);
            this.detonateTNT(bx, by, bz);
          } else {
            this.world.setBlock(bx, by, bz, BlockId.AIR, true);
            if (Math.random() < 0.4 && BLOCK_DEFS[nb].drop !== BlockId.AIR) {
              this.drops.push({
                id: this.nextId++,
                block: BLOCK_DEFS[nb].drop,
                x: bx + 0.5,
                y: by + 0.3,
                z: bz + 0.5,
                vx: (Math.random() - 0.5) * 2.5,
                vy: 4.0,
                vz: (Math.random() - 0.5) * 2.5,
                age: 0,
              });
            }
          }
        }
      }
    }

    this.spawnBlockParticles(cx + 0.5, cy + 0.5, cz + 0.5, '#ffe066', 16);
    this.onToast?.('BOOM!');
  }

  private tryPlaceBlock(h: RaycastHit): void {
    const slot = this.player.hotbar[this.player.selectedSlot];
    if (!slot || slot.count <= 0) return;

    const px = h.tx + h.nx;
    const py = h.ty + h.ny;
    const pz = h.tz + h.nz;
    if (py <= 0 || py >= WORLD_H) return;

    const existing = this.world.getBlock(px, py, pz);
    if (existing !== BlockId.AIR && existing !== BlockId.WATER) return;

    // Prevent placing a solid block directly inside the player's body
    if (BLOCK_DEFS[slot.block].solid) {
      const p = this.player;
      if (
        Math.abs(p.x - (px + 0.5)) < 0.72 &&
        Math.abs(p.z - (pz + 0.5)) < 0.72 &&
        py >= Math.floor(p.y) &&
        py <= Math.floor(p.y + 1.65)
      ) {
        return;
      }
    }

    this.world.setBlock(px, py, pz, slot.block, true);
    this.player.swingPhase = 1;
    soundEngine.playPlace();

    if (!this.player.creative) {
      slot.count--;
      if (slot.count <= 0) {
        this.player.hotbar[this.player.selectedSlot] = null;
      }
      this.onHotbarChange?.();
    }
  }

  canFitItem(block: BlockId): boolean {
    for (const s of this.player.hotbar) {
      if (!s || (s.block === block && s.count < 99)) return true;
    }
    for (const s of this.player.backpack) {
      if (!s || (s.block === block && s.count < 99)) return true;
    }
    return false;
  }

  addItem(block: BlockId, count: number): boolean {
    for (const s of this.player.hotbar) {
      if (s && s.block === block && s.count < 99) {
        s.count = Math.min(99, s.count + count);
        this.onHotbarChange?.();
        return true;
      }
    }
    for (const s of this.player.backpack) {
      if (s && s.block === block && s.count < 99) {
        s.count = Math.min(99, s.count + count);
        this.onHotbarChange?.();
        return true;
      }
    }
    for (let i = 0; i < this.player.hotbar.length; i++) {
      if (!this.player.hotbar[i]) {
        this.player.hotbar[i] = { block, count: Math.min(99, count) };
        this.onHotbarChange?.();
        return true;
      }
    }
    for (let i = 0; i < this.player.backpack.length; i++) {
      if (!this.player.backpack[i]) {
        this.player.backpack[i] = { block, count: Math.min(99, count) };
        this.onHotbarChange?.();
        return true;
      }
    }
    return false;
  }

  swapBackpackWithHotbar(bagIdx: number): void {
    if (bagIdx < 0 || bagIdx >= this.player.backpack.length) return;
    const h = this.player.selectedSlot;
    const tmp = this.player.hotbar[h];
    this.player.hotbar[h] = this.player.backpack[bagIdx];
    this.player.backpack[bagIdx] = tmp;
    soundEngine.playPickup();
    this.onHotbarChange?.();
  }

  countItem(block: BlockId): number {
    let total = 0;
    for (const s of this.player.hotbar) {
      if (s && s.block === block) total += s.count;
    }
    for (const s of this.player.backpack) {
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
        for (let i = 0; i < this.player.backpack.length && rem > 0; i++) {
          const s = this.player.backpack[i];
          if (s && s.block === ing.block) {
            const take = Math.min(s.count, rem);
            s.count -= take;
            rem -= take;
            if (s.count <= 0) this.player.backpack[i] = null;
          }
        }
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
    this.onToast?.(`CRAFTED +${recipe.count} ${BLOCK_DEFS[recipe.result].name.toUpperCase()}`);
    this.onHotbarChange?.();
    return true;
  }

  private updateMobs(dt: number): void {
    const p = this.player;
    const night = this.getNightFactor();

    this.mobSpawnTimer -= dt;
    if (this.mobSpawnTimer <= 0 && this.mobs.length < 8) {
      this.mobSpawnTimer = 3.5;
      const ang = Math.random() * Math.PI * 2;
      const dist = 10 + Math.random() * 10;
      const sx = p.x + Math.cos(ang) * dist;
      const sz = p.z + Math.sin(ang) * dist;
      const tx = Math.floor(sx);
      const tz = Math.floor(sz);
      const topY = this.world.getTopY(tx, tz);
      const topB = this.world.getBlock(tx, topY, tz);
      if (topB !== BlockId.WATER && topB !== BlockId.AIR) {
        const isNightMob = night > 0.45 && Math.random() < 0.7;
        const kind: MobEntity['kind'] = isNightMob ? 'sporeling' : Math.random() < 0.25 ? 'golem' : 'slime';
        this.mobs.push({
          id: this.nextId++,
          kind,
          x: sx,
          y: topY + 1,
          z: sz,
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

      const dist = Math.hypot(m.x - p.x, m.z - p.z);
      if (dist > 34) {
        this.mobs.splice(i, 1);
        continue;
      }

      m.aiTimer -= dt;
      if (m.hostile && dist < 12 && !p.creative) {
        m.facing = Math.atan2(p.z - m.z, p.x - m.x);
        const spd = 2.6;
        m.vx = Math.cos(m.facing) * spd;
        m.vz = Math.sin(m.facing) * spd;
        m.hopPhase += dt * 9;
      } else if (m.aiTimer <= 0) {
        m.aiTimer = 1.5 + Math.random() * 2.5;
        if (Math.random() < 0.65) {
          m.facing = Math.random() * Math.PI * 2;
          const spd = m.kind === 'golem' ? 1.1 : 1.7;
          m.vx = Math.cos(m.facing) * spd;
          m.vz = Math.sin(m.facing) * spd;
        } else {
          m.vx = 0;
          m.vz = 0;
        }
      }

      if (Math.hypot(m.vx, m.vz) > 0.2) {
        m.hopPhase += dt * 7;
        const nx = m.x + m.vx * dt;
        const nz = m.z + m.vz * dt;
        const ntx = Math.floor(nx);
        const ntz = Math.floor(nz);
        const gh = this.world.getGroundHeight(ntx, ntz);
        if (Math.abs(gh - m.y) <= 1.1 && this.world.getBlock(ntx, gh - 1, ntz) !== BlockId.WATER) {
          m.x = nx;
          m.z = nz;
          m.y = gh;
        } else {
          m.vx *= -0.5;
          m.vz *= -0.5;
        }
      }

      if (m.hostile && !p.creative && p.invuln <= 0 && dist < 1.0 && Math.abs(m.y - p.y) < 1.5) {
        p.hp = Math.max(0, p.hp - 12);
        p.invuln = 0.85;
        this.addTrauma(0.5);
        soundEngine.playHit();
        if (p.hp <= 0) {
          p.hp = p.maxHp;
          p.x = 0.5;
          p.z = 0.5;
          p.y = this.world.getGroundHeight(0, 0);
          this.onToast?.('RESPAWNED AT SPAWN');
        }
      }
    }
  }

  private damageMob(m: MobEntity, dmg: number): void {
    m.hp -= dmg;
    m.hitFlash = 0.16;
    soundEngine.playHit();
    this.addTrauma(0.28);
    // Punchy knockback away from player!
    const kx = m.x - this.player.x;
    const kz = m.z - this.player.z;
    const kd = Math.max(0.1, Math.hypot(kx, kz));
    const nx = m.x + (kx / kd) * 0.55;
    const nz = m.z + (kz / kd) * 0.55;
    const gh = this.world.getGroundHeight(Math.floor(nx), Math.floor(nz));
    if (Math.abs(gh - m.y) <= 1.2) {
      m.x = nx;
      m.z = nz;
      m.y = gh;
    }
    this.spawnBlockParticles(m.x, m.y + 0.5, m.z, m.kind === 'slime' ? '#22e58a' : '#ff4466', 6);

    if (m.hp <= 0) {
      const idx = this.mobs.indexOf(m);
      if (idx >= 0) this.mobs.splice(idx, 1);
      const dropBlock =
        m.kind === 'golem' ? BlockId.GOLD_ORE : m.kind === 'sporeling' ? BlockId.CRYSTAL_ORE : BlockId.SPORE_GRASS;
      this.drops.push({
        id: this.nextId++,
        block: dropBlock,
        x: m.x,
        y: m.y + 0.4,
        z: m.z,
        vx: (Math.random() - 0.5) * 1.8,
        vy: 3.6,
        vz: (Math.random() - 0.5) * 1.8,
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

      d.vy -= 16 * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.z += d.vz * dt;
      d.vx *= 0.9;
      d.vz *= 0.9;

      const gh = this.world.getGroundHeight(Math.floor(d.x), Math.floor(d.z));
      if (d.y < gh) {
        d.y = gh;
        d.vy = 0;
      }

      // Only magnet-pull & collect if the player's hotbar can actually hold this block!
      if (d.age > 0.2 && this.canFitItem(d.block)) {
        const dx = p.x - d.x;
        const dy = p.y + 0.5 - d.y;
        const dz = p.z - d.z;
        const dist = Math.hypot(dx, dy, dz);
        if (dist < 2.6) {
          d.x += (dx / Math.max(0.1, dist)) * dt * 8.0;
          d.y += (dy / Math.max(0.1, dist)) * dt * 6.0;
          d.z += (dz / Math.max(0.1, dist)) * dt * 8.0;
        }
        if (dist < 1.25) {
          if (this.addItem(d.block, 1)) {
            soundEngine.playPickup();
            this.drops.splice(i, 1);
          }
        }
      }
    }
  }

  private spawnBlockParticles(x: number, y: number, z: number, color: string, count: number): void {
    for (let i = 0; i < count; i++) {
      if (this.particles.length > 70) this.particles.shift();
      this.particles.push({
        x,
        y,
        z,
        vx: (Math.random() - 0.5) * 4,
        vy: 1.8 + Math.random() * 3,
        vz: (Math.random() - 0.5) * 4,
        color,
        size: Math.random() < 0.5 ? 2 : 3,
        life: 0.35 + Math.random() * 0.25,
        maxLife: 0.6,
      });
    }
  }

  private updateParticles(dt: number): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.life -= dt;
      if (pt.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      pt.vy -= 14 * dt;
      pt.x += pt.vx * dt;
      pt.y = Math.max(0.5, pt.y + pt.vy * dt);
      pt.z += pt.vz * dt;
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
          yaw: this.player.yaw,
          pitch: this.player.pitch,
          hp: this.player.hp,
          creative: this.player.creative,
          hotbar: this.player.hotbar,
          backpack: this.player.backpack,
        },
        dayTime: this.dayTime,
      };
      localStorage.setItem(SAVE_KEY, JSON.stringify(data));
    } catch {
      // ignore storage errors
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
        this.player.z = data.player.z ?? 0.5;
        this.player.y = data.player.y ?? this.world.getGroundHeight(Math.floor(this.player.x), Math.floor(this.player.z));
        this.player.yaw = data.player.yaw ?? 0.4;
        this.player.pitch = data.player.pitch ?? -0.15;
        this.player.hp = data.player.hp ?? 100;
        this.player.creative = !!data.player.creative;
        this.player.flying = this.player.creative;
        if (Array.isArray(data.player.hotbar)) {
          this.player.hotbar = data.player.hotbar;
        }
        this.player.backpack = Array.isArray(data.player.backpack)
          ? data.player.backpack
          : new Array(18).fill(null);
        // Unstick if a previous save had player inside a solid block
        if (!this.canStandAt(this.player.x, this.player.y, this.player.z)) {
          this.player.y = this.world.getGroundHeight(Math.floor(this.player.x), Math.floor(this.player.z));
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
    this.renderer.clearAllMeshes();
    this.mobs = [];
    this.drops = [];
    this.particles = [];
    this.player = this.createDefaultPlayer();
    this.dayTime = 0.22;
    this.onToast?.('NEW WORLD GENERATED!');
    this.onHotbarChange?.();
    this.onHudUpdate?.();
  }

  teleportTo(tx: number, tz: number): void {
    const x = Math.round(tx);
    const z = Math.round(tz);
    // Land on the true highest block of the column (bridge deck, rooftop, water surface) instead of the sea floor!
    const topY = this.world.getTopY(x, z);
    this.player.x = x + 0.5;
    this.player.z = z + 0.5;
    this.player.y = topY + 1 + (this.player.flying ? 2 : 0);
    this.player.vy = 0;
    this.camBurst();
    soundEngine.playCraft();
    this.onToast?.(`TELEPORTED TO X:${x} Z:${z}`);
    this.onHudUpdate?.();
  }

  /** Mesh a big batch of nearby chunks over the next frames so the destination never looks empty */
  private camBurst(): void {
    this.renderer.burstFrames = 30;
  }

  async spawnInCity(query: string, onProgress?: (msg: string) => void): Promise<VoxelCityMap> {
    const city = await loadVoxelCity(query, onProgress);
    this.world.setCityMap(city);
    this.renderer.clearAllMeshes();
    this.mobs = [];
    this.drops = [];
    this.particles = [];
    const sx = city.spawn.x;
    const sz = city.spawn.z;
    const groundY = this.world.getGroundHeight(sx, sz);
    this.player.x = sx + 0.5;
    this.player.z = sz + 0.5;
    // Start slightly elevated in Creative Fly so you see the sweeping real skyline right away!
    this.player.y = groundY + (this.player.flying ? 6 : 0);
    this.player.yaw = city.spawn.yaw;
    this.player.pitch = -0.06;
    this.camBurst();
    this.player.vy = 0;
    this.dayTime = 0.22;
    this.onToast?.(`WELCOME TO ${city.name.toUpperCase()}`);
    this.onHotbarChange?.();
    this.onHudUpdate?.();
    return city;
  }
}
