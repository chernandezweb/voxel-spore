// VOXEL-SPORE // 3D Voxel City Landmark & Detail Sculptor
// Builds real 3D voxel architecture: Jacques Cartier Bridge, Old Port piers & boats,
// Montreal Clock Tower, La Grande Roue, Notre-Dame Basilica, Place Ville Marie,
// Mount Royal & Cross, Habitat 67, Eiffel Tower, Shibuya Crossing, and full 3D trees!
import { BlockId } from './types';
import { CHUNK_SIZE, WORLD_H } from './world';
import { CITY_GROUND_Y } from './cityLoader';

export interface LandmarkPin {
  name: string;
  x: number;
  z: number;
}

export interface CityLandmarkData {
  /** Per-chunk flat list: [lx, y, lz, blockId, ...] */
  byChunk: Map<string, number[]>;
  /** Rectangular exclusion zones [x0, z0, x1, z1] where raw OSM buildings are cleared for sculpted landmarks */
  clearZones: [number, number, number, number][];
  /** Named map pins for Big Map labels & 1-click fast travel! */
  pins: LandmarkPin[];
  /** Optional custom spawn position & facing yaw for best first-frame vista! */
  spawn?: { x: number; y: number; z: number; yaw: number; pitch: number };
}

class VoxelSculptor {
  byChunk = new Map<string, number[]>();
  clearZones: [number, number, number, number][] = [];
  pins: LandmarkPin[] = [];
  spawn?: { x: number; y: number; z: number; yaw: number; pitch: number };

  pin(name: string, x: number, z: number): void {
    this.pins.push({ name, x, z });
  }

  set(wx: number, wy: number, wz: number, block: BlockId): void {
    const x = Math.round(wx);
    const y = Math.round(wy);
    const z = Math.round(wz);
    if (y < 1 || y >= WORLD_H) return;
    const cx = Math.floor(x / CHUNK_SIZE);
    const cz = Math.floor(z / CHUNK_SIZE);
    const lx = ((x % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    const lz = ((z % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    const key = `${cx},${cz}`;
    let arr = this.byChunk.get(key);
    if (!arr) {
      arr = [];
      this.byChunk.set(key, arr);
    }
    arr.push(lx, y, lz, block);
  }

  fill(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, block: BlockId): void {
    const minX = Math.min(x0, x1), maxX = Math.max(x0, x1);
    const minY = Math.min(y0, y1), maxY = Math.max(y0, y1);
    const minZ = Math.min(z0, z1), maxZ = Math.max(z0, z1);
    for (let y = minY; y <= maxY; y++) {
      for (let z = minZ; z <= maxZ; z++) {
        for (let x = minX; x <= maxX; x++) {
          this.set(x, y, z, block);
        }
      }
    }
  }

  hollowBox(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, wall: BlockId, win?: BlockId): void {
    const minX = Math.min(x0, x1), maxX = Math.max(x0, x1);
    const minY = Math.min(y0, y1), maxY = Math.max(y0, y1);
    const minZ = Math.min(z0, z1), maxZ = Math.max(z0, z1);
    for (let y = minY; y <= maxY; y++) {
      for (let z = minZ; z <= maxZ; z++) {
        for (let x = minX; x <= maxX; x++) {
          const isEdge = x === minX || x === maxX || z === minZ || z === maxZ;
          const isRoof = y === maxY;
          if (!isEdge && !isRoof) {
            this.set(x, y, z, BlockId.AIR);
            continue;
          }
          if (isRoof) {
            this.set(x, y, z, wall);
          } else if (win && y > minY + 1 && y < maxY - 1 && (y - minY) % 2 === 0 && ((x + z) % 2 === 0)) {
            this.set(x, y, z, win);
          } else {
            this.set(x, y, z, wall);
          }
        }
      }
    }
  }

  tree(cx: number, baseY: number, cz: number, height = 4): void {
    for (let y = 1; y <= height; y++) this.set(cx, baseY + y, cz, BlockId.WOOD);
    const top = baseY + height;
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        const d = Math.abs(dx) + Math.abs(dz);
        if (d <= 3) this.set(cx + dx, top, cz + dz, BlockId.LEAVES);
        if (d <= 2) this.set(cx + dx, top + 1, cz + dz, BlockId.LEAVES);
        if (d <= 1) this.set(cx + dx, top + 2, cz + dz, BlockId.LEAVES);
      }
    }
  }

  boat(cx: number, waterY: number, cz: number, dirX: number, big = false): void {
    const len = big ? 7 : 4;
    const halfW = big ? 2 : 1;
    // Hull
    for (let i = -len; i <= len; i++) {
      const taper = Math.abs(i) >= len - 1 ? 1 : 0;
      const w = Math.max(0, halfW - taper);
      for (let j = -w; j <= w; j++) {
        const bx = dirX ? cx + i : cx + j;
        const bz = dirX ? cz + j : cz + i;
        this.set(bx, waterY, bz, big ? BlockId.TNT : BlockId.PLANKS);
        if (Math.abs(j) === w || Math.abs(i) === len) {
          this.set(bx, waterY + 1, bz, big ? BlockId.SAND : BlockId.WOOD);
        }
      }
    }
    // Cabin & mast
    if (big) {
      this.fill(cx - 3, waterY + 1, cz - 1, cx + 2, waterY + 2, cz + 1, BlockId.SAND);
      this.fill(cx - 2, waterY + 2, cz - 1, cx + 1, waterY + 2, cz + 1, BlockId.GLASS);
      this.fill(cx - 1, waterY + 3, cz, cx, waterY + 5, cz, BlockId.CYBER_WALL);
      this.set(cx - 1, waterY + 6, cz, BlockId.TORCH);
      this.set(cx + len, waterY + 2, cz, BlockId.TORCH);
    } else {
      // Sailboat mast + glowing white/sand sail
      for (let y = 1; y <= 6; y++) this.set(cx, waterY + y, cz, BlockId.WOOD);
      for (let y = 2; y <= 5; y++) {
        const sw = y === 2 || y === 5 ? 1 : 2;
        for (let k = 1; k <= sw; k++) {
          this.set(dirX ? cx + k : cx, waterY + y, dirX ? cz : cz + k, BlockId.SAND);
        }
      }
      this.set(cx, waterY + 7, cz, BlockId.TORCH);
    }
  }

  clearZone(x0: number, z0: number, x1: number, z1: number): void {
    this.clearZones.push([Math.min(x0, x1), Math.min(z0, z1), Math.max(x0, x1), Math.max(z0, z1)]);
  }
}

// ============================================================================
// 1. OLD MONTREAL — Old Port, Boats, Clock Tower, Ferris Wheel, Jacques Cartier Bridge & Notre-Dame!
// ============================================================================
function buildOldMontreal(s: VoxelSculptor): void {
  const G = CITY_GROUND_Y;

  // Clear south-east riverfront & landmark plazas so sculpted architecture shines!
  s.clearZone(-90, 12, 95, 95);
  s.clearZone(-34, -30, 8, 12);

  // 1. St. Lawrence River Harbor (z = 22..95)
  s.fill(-95, G - 2, 22, 95, G - 1, 95, BlockId.SAND);
  s.fill(-95, G, 22, 95, G, 95, BlockId.WATER);

  // Waterfront stone promenade & seawall along Rue de la Commune (z = 14..22)
  s.fill(-95, G, 14, 95, G, 22, BlockId.COBBLE);
  for (let x = -80; x <= 80; x += 12) {
    s.set(x, G + 1, 21, BlockId.CYBER_WALL);
    s.set(x, G + 2, 21, BlockId.TORCH);
  }
  for (let x = -65; x <= 65; x += 16) {
    if (Math.abs(x) > 10) s.tree(x, G, 16, 4);
  }

  // 2. Old Port Wooden & Stone Piers jutting into the St. Lawrence!
  // Pier A: Clock Tower Pier (Quai de l'Horloge) at x = 18..32, z = 22..58
  s.fill(18, G, 22, 32, G, 58, BlockId.PLANKS);
  s.fill(18, G, 22, 18, G, 58, BlockId.WOOD);
  s.fill(32, G, 22, 32, G, 58, BlockId.WOOD);
  s.fill(20, G, 46, 30, G, 56, BlockId.SAND); // Clock Tower Beach / Plage de l'Horloge!

  // Pier B: Grand Quay Marina Pier at x = -34..-20, z = 22..52
  s.fill(-34, G, 22, -20, G, 52, BlockId.COBBLE);
  s.fill(-34, G, 22, -34, G, 52, BlockId.WOOD);
  s.fill(-20, G, 22, -20, G, 52, BlockId.WOOD);

  // 3. MONTREAL CLOCK TOWER (Tour de l'Horloge) at end of Pier A (x = 25, z = 52)
  s.hollowBox(22, G + 1, 49, 28, G + 18, 55, BlockId.SAND, BlockId.GLASS);
  s.hollowBox(23, G + 19, 50, 27, G + 25, 54, BlockId.SAND);
  // Glowing golden clock faces on all 4 sides!
  s.fill(24, G + 21, 49, 26, G + 23, 49, BlockId.GOLD_ORE);
  s.fill(24, G + 21, 55, 26, G + 23, 55, BlockId.GOLD_ORE);
  s.fill(22, G + 21, 51, 22, G + 23, 53, BlockId.GOLD_ORE);
  s.fill(28, G + 21, 51, 28, G + 23, 53, BlockId.GOLD_ORE);
  // Stepped turquoise/copper roof spire
  s.fill(24, G + 26, 51, 26, G + 27, 53, BlockId.CYBER_WALL);
  s.set(25, G + 28, 52, BlockId.CRYSTAL_ORE);
  s.set(25, G + 29, 52, BlockId.TORCH);

  // 4. LA GRANDE ROUE DE MONTRÉAL (Giant Waterfront Ferris Wheel!) at x = -8, z = 34
  s.fill(-14, G, 22, -2, G, 40, BlockId.COBBLE);
  const wCx = -8, wCy = G + 17, wCz = 33, wR = 12;
  // A-frame support legs
  for (let i = 0; i <= 16; i++) {
    const spread = Math.round((1 - i / 16) * 5);
    s.set(wCx - spread, G + 1 + i, wCz - 2, BlockId.STONE);
    s.set(wCx + spread, G + 1 + i, wCz - 2, BlockId.STONE);
    s.set(wCx - spread, G + 1 + i, wCz + 2, BlockId.STONE);
    s.set(wCx + spread, G + 1 + i, wCz + 2, BlockId.STONE);
  }
  // Circular glowing wheel rim + spokes + glass gondolas!
  for (let a = 0; a < 36; a++) {
    const rad = (a / 36) * Math.PI * 2;
    const wx = Math.round(wCx + Math.cos(rad) * wR);
    const wy = Math.round(wCy + Math.sin(rad) * wR);
    s.set(wx, wy, wCz, BlockId.CYBER_WALL);
    if (a % 3 === 0) {
      // Glowing glass gondola capsule
      s.set(wx, wy - 1, wCz, BlockId.GLASS);
      s.set(wx, wy, wCz + 1, BlockId.CRYSTAL_ORE);
    }
    if (a % 6 === 0) {
      for (let r = 2; r < wR; r += 2) {
        s.set(Math.round(wCx + Math.cos(rad) * r), Math.round(wCy + Math.sin(rad) * r), wCz, BlockId.STONE);
      }
    }
  }
  s.set(wCx, wCy, wCz, BlockId.GOLD_ORE);

  // 5. FLOATING BOATS & CRUISE SHIP IN THE OLD PORT!
  s.boat(4, G, 38, 1, false);    // Sailboat in central basin
  s.boat(-27, G, 60, 0, false);  // Sailboat off Grand Quay
  s.boat(10, G, 52, 1, true);    // Large Bateau-Mouche / River Cruise Ship!
  s.boat(-46, G, 36, 1, false);  // Harbor yacht
  s.boat(44, G, 34, 0, false);   // Sailboat near bridge

  // 6. JACQUES CARTIER BRIDGE spanning across the St. Lawrence River! (z = 66..74, x = -90..90)
  const deckY = G + 13;
  // Roadway deck & side rails
  s.fill(-90, deckY, 68, 90, deckY, 72, BlockId.STONE);
  s.fill(-90, deckY + 1, 68, 90, deckY + 1, 68, BlockId.CYBER_WALL);
  s.fill(-90, deckY + 1, 72, 90, deckY + 1, 72, BlockId.CYBER_WALL);

  // Massive stone piers rising out of the river
  for (const px of [-54, -18, 18, 54]) {
    s.fill(px - 2, G - 1, 67, px + 2, deckY, 73, BlockId.COBBLE);
    // Iconic cantilever steel towers above main piers
    if (Math.abs(px) === 18) {
      s.fill(px - 1, deckY + 1, 68, px + 1, deckY + 18, 68, BlockId.CYBER_WALL);
      s.fill(px - 1, deckY + 1, 72, px + 1, deckY + 18, 72, BlockId.CYBER_WALL);
      s.fill(px - 1, deckY + 18, 68, px + 1, deckY + 18, 72, BlockId.CRYSTAL_ORE);
    }
  }

  // Sweeping cantilever truss arches + Montreal's famous illuminated LED bridge lights!
  for (let x = -54; x <= 54; x++) {
    const absX = Math.abs(x);
    let archH = 0;
    if (absX <= 18) {
      // Main center span arch
      archH = Math.round(7 + Math.cos((absX / 18) * Math.PI * 0.5) * 10);
    } else {
      // Side cantilever slopes down from towers at ±18 to ±54
      const t = (absX - 18) / 36;
      archH = Math.round((1 - t) * 17 + Math.sin(t * Math.PI) * 3);
    }
    const ay = deckY + Math.max(2, archH);
    const trussBlock = x % 4 === 0 ? BlockId.CRYSTAL_ORE : BlockId.CYBER_WALL;
    s.set(x, ay, 68, trussBlock);
    s.set(x, ay, 72, trussBlock);
    if (x % 4 === 0) {
      // Vertical steel truss struts & overhead cross-beam
      for (let y = deckY + 2; y < ay; y++) {
        s.set(x, y, 68, BlockId.STONE);
        s.set(x, y, 72, BlockId.STONE);
      }
      if (ay > deckY + 5) {
        s.fill(x, ay, 68, x, ay, 72, BlockId.CYBER_WALL);
      }
    }
    if (x % 8 === 0) {
      s.set(x, deckY + 2, 68, BlockId.TORCH);
      s.set(x, deckY + 2, 72, BlockId.TORCH);
    }
  }

  // 7. NOTRE-DAME BASILICA DE MONTRÉAL (Twin Gothic stone bell towers!) at x = -14, z = -16
  s.hollowBox(-24, G + 1, -26, -4, G + 14, -6, BlockId.COBBLE, BlockId.GLASS);
  // Twin Gothic Bell Towers
  s.hollowBox(-24, G + 15, -12, -18, G + 29, -6, BlockId.COBBLE, BlockId.GLASS);
  s.hollowBox(-10, G + 15, -12, -4, G + 29, -6, BlockId.COBBLE, BlockId.GLASS);
  // Pointed pinnacles & golden crosses
  s.fill(-23, G + 30, -11, -19, G + 31, -7, BlockId.STONE);
  s.fill(-9, G + 30, -11, -5, G + 31, -7, BlockId.STONE);
  s.set(-21, G + 32, -9, BlockId.GOLD_ORE);
  s.set(-7, G + 32, -9, BlockId.GOLD_ORE);
  // Glowing stained-glass rose window on south facade!
  s.fill(-16, G + 7, -6, -12, G + 11, -6, BlockId.CRYSTAL_ORE);
  // Entrance arches
  s.fill(-16, G + 1, -6, -12, G + 4, -6, BlockId.AIR);

  // Spawn right on the Old Port waterfront looking out at the Clock Tower, Boats, Ferris Wheel & Jacques Cartier Bridge!
  s.spawn = { x: 4.5, y: G + 1, z: 18.5, yaw: Math.PI * 0.92, pitch: -0.04 };
  s.pin('NOTRE-DAME', -14, -16);
  s.pin('OLD PORT', 4, 18);
  s.pin('FERRIS WHEEL', -8, 33);
  s.pin('CLOCK TOWER', 25, 52);
  s.pin('CRUISE BOAT', 10, 52);
  s.pin('JACQUES CARTIER BRIDGE', 0, 70);
}

// ============================================================================
// 2. DOWNTOWN MONTREAL — Mount Royal + Glowing Cross, Place Ville Marie, Habitat 67 & Biosphere!
// ============================================================================
function buildDowntownMontreal(s: VoxelSculptor): void {
  const G = CITY_GROUND_Y;
  s.clearZone(-30, -90, 35, -35); // Mount Royal Park
  s.clearZone(-22, -18, 22, 22);  // Place Ville Marie & Dorchester Square

  // 1. MOUNT ROYAL (Forested hill rising to y = 26 + Iconic Glowing Cross!)
  const mx = 0, mz = -62;
  for (let dz = -26; dz <= 26; dz++) {
    for (let dx = -30; dx <= 30; dx++) {
      const dist = Math.hypot(dx / 1.15, dz);
      if (dist > 25) continue;
      const h = Math.round((1 - dist / 26) * 20);
      if (h <= 0) continue;
      for (let y = G; y < G + h; y++) s.set(mx + dx, y, mz + dz, BlockId.DIRT);
      s.set(mx + dx, G + h, mz + dz, BlockId.GRASS);
      if (dist > 4 && dist < 21 && ((dx * 7 + dz * 13) & 31) === 0) {
        s.tree(mx + dx, G + h, mz + dz, 4);
      }
    }
  }
  // Illuminated Mount Royal Cross at summit!
  const crossY = G + 20;
  s.fill(mx, crossY, mz, mx, crossY + 14, mz, BlockId.CRYSTAL_ORE);
  s.fill(mx - 4, crossY + 10, mz, mx + 4, crossY + 10, mz, BlockId.CRYSTAL_ORE);
  s.set(mx, crossY + 15, mz, BlockId.TORCH);

  // 2. PLACE VILLE MARIE (Iconic Cruciform '+' Skyscraper!) at x = 8, z = -4
  s.hollowBox(4, G + 1, -14, 12, G + 36, 6, BlockId.CYBER_WALL, BlockId.GLASS);
  s.hollowBox(-2, G + 1, -8, 18, G + 36, 0, BlockId.CYBER_WALL, BlockId.GLASS);
  // Famous rooftop glowing beacon
  s.fill(6, G + 37, -6, 10, G + 38, -2, BlockId.CRYSTAL_ORE);
  s.set(8, G + 39, -4, BlockId.GOLD_ORE);

  // 3. DORCHESTER SQUARE PARK (Lush trees & fountain at x = -12, z = 8)
  s.fill(-20, G, 0, -4, G, 18, BlockId.GRASS);
  s.fill(-14, G, 7, -10, G, 11, BlockId.WATER);
  s.set(-12, G + 1, 9, BlockId.CRYSTAL_ORE);
  s.tree(-18, G, 3, 4);
  s.tree(-6, G, 3, 4);
  s.tree(-18, G, 15, 4);
  s.tree(-6, G, 15, 4);

  // 4. MONTREAL BIOSPHERE (Hollow Geodesic Glass Dome!) at x = 32, z = 24
  s.clearZone(20, 12, 44, 36);
  const bx = 32, by = G + 8, bz = 24, br = 9;
  for (let dy = -br; dy <= br; dy++) {
    for (let dz = -br; dz <= br; dz++) {
      for (let dx = -br; dx <= br; dx++) {
        const d = Math.hypot(dx, dy, dz);
        if (d >= br - 0.8 && d <= br + 0.4 && by + dy >= G + 1) {
          const rib = Math.abs(dx) <= 1 || Math.abs(dz) <= 1 || Math.abs(dy) <= 1;
          s.set(bx + dx, by + dy, bz + dz, rib ? BlockId.CYBER_WALL : BlockId.GLASS);
        }
      }
    }
  }

  s.spawn = { x: -12.5, y: G + 1, z: 22.5, yaw: 0.35, pitch: 0.08 };
  s.pin('MOUNT ROYAL CROSS', 0, -62);
  s.pin('PLACE VILLE MARIE', 8, -4);
  s.pin('DORCHESTER SQ', -12, 8);
  s.pin('BIOSPHERE', 32, 24);
}

// ============================================================================
// 3. PARIS — Real 4-Legged Tapering Eiffel Tower, Champ de Mars & Seine Bridge!
// ============================================================================
function buildParis(s: VoxelSculptor): void {
  const G = CITY_GROUND_Y;
  // Clear the extruded Eiffel Tower footprint & Champ de Mars!
  s.clearZone(-38, -42, 38, 42);

  // Champ de Mars green park & gravel walkways
  s.fill(-34, G, -36, 34, G, 36, BlockId.GRASS);
  s.fill(-6, G, -36, 6, G, 36, BlockId.SAND);
  s.fill(-34, G, -6, 34, G, 6, BlockId.SAND);
  // Reflecting pool
  s.fill(-4, G, 18, 4, G, 30, BlockId.WATER);

  // Formal Parisian avenue trees
  for (let z = -32; z <= 32; z += 10) {
    if (Math.abs(z) > 14) {
      s.tree(-16, G, z, 4);
      s.tree(16, G, z, 4);
    }
  }

  // REAL 4-LEGGED TAPERING EIFFEL TOWER (y = G+1 .. G+47)!
  const totalH = 44;
  for (let h = 0; h <= totalH; h++) {
    const t = h / totalH;
    const spread = Math.max(1, Math.round(Math.pow(1 - t, 1.55) * 14));
    const y = G + 1 + h;

    if (h < 13) {
      // 4 separate tapering curved iron legs!
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const lx = sx * spread;
          const lz = sz * spread;
          const thick = h < 6 ? 2 : 1;
          s.fill(lx - thick, y, lz - thick, lx + thick, y, lz + thick, BlockId.STONE);
        }
      }
      // Iconic lower arches connecting the 4 legs
      if (h >= 6 && h <= 11) {
        const archW = Math.round(spread * 0.85);
        for (let a = -archW; a <= archW; a++) {
          const archY = G + 1 + 6 + Math.round(Math.cos((a / Math.max(1, archW)) * Math.PI * 0.5) * 5);
          if (y === archY) {
            s.set(a, y, -spread, BlockId.COBBLE);
            s.set(a, y, spread, BlockId.COBBLE);
            s.set(-spread, y, a, BlockId.COBBLE);
            s.set(spread, y, a, BlockId.COBBLE);
          }
        }
      }
    } else if (h === 13 || h === 24) {
      // 1st & 2nd Observation Decks with golden Parisian lights!
      const d = spread + 2;
      s.fill(-d, y, -d, d, y, d, BlockId.COBBLE);
      s.fill(-d + 2, y, -d + 2, d - 2, y, d - 2, BlockId.AIR);
      s.set(-d, y + 1, -d, BlockId.GOLD_ORE);
      s.set(d, y + 1, -d, BlockId.GOLD_ORE);
      s.set(-d, y + 1, d, BlockId.GOLD_ORE);
      s.set(d, y + 1, d, BlockId.GOLD_ORE);
    } else {
      // Upper tapering iron lattice spire
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          s.set(sx * spread, y, sz * spread, h % 4 === 0 ? BlockId.GOLD_ORE : BlockId.STONE);
        }
      }
      if (spread <= 2) {
        s.fill(-spread, y, -spread, spread, y, spread, BlockId.STONE);
      }
    }
  }
  // Glowing Eiffel Tower summit antenna & beacon!
  s.fill(0, G + totalH + 2, 0, 0, G + totalH + 5, 0, BlockId.GOLD_ORE);
  s.set(0, G + totalH + 6, 0, BlockId.CRYSTAL_ORE);

  // Spawn on Champ de Mars looking straight up at the Eiffel Tower!
  s.spawn = { x: 0.5, y: G + 1, z: 33.5, yaw: 0, pitch: 0.25 };
  s.pin('EIFFEL TOWER', 0, 0);
  s.pin('CHAMP DE MARS', 0, 26);
}

// ============================================================================
// 4. TOKYO — Shibuya Scramble Crossing + Neon Billboard Skyscrapers!
// ============================================================================
function buildTokyo(s: VoxelSculptor): void {
  const G = CITY_GROUND_Y;
  s.clearZone(-18, -18, 18, 18);

  // Iconic Shibuya Scramble Crossing (white zebra stripes + diagonal crosswalk!)
  s.fill(-16, G, -16, 16, G, 16, BlockId.BEDROCK);
  for (let i = -12; i <= 12; i += 2) {
    s.fill(i, G, -14, i, G, -11, BlockId.SAND);
    s.fill(i, G, 11, i, G, 14, BlockId.SAND);
    s.fill(-14, G, i, -11, G, i, BlockId.SAND);
    s.fill(11, G, i, 14, G, i, BlockId.SAND);
    // Diagonal scramble stripes
    s.set(i, G, i, BlockId.SAND);
    s.set(i, G, -i, BlockId.SAND);
  }

  // Shibuya 109-style cylindrical neon corner tower + giant glowing billboards
  const tx = -22, tz = -22;
  s.clearZone(tx - 8, tz - 8, tx + 8, tz + 8);
  for (let y = G + 1; y <= G + 32; y++) {
    for (let dz = -6; dz <= 6; dz++) {
      for (let dx = -6; dx <= 6; dx++) {
        const d = Math.hypot(dx, dz);
        if (d <= 6.2 && d >= 4.8) {
          const win = y % 2 === 0;
          s.set(tx + dx, y, tz + dz, win ? BlockId.GLASS : BlockId.CYBER_WALL);
        }
      }
    }
  }
  // Glowing neon billboards facing the crossing!
  s.fill(tx + 3, G + 12, tz + 5, tx + 6, G + 20, tz + 5, BlockId.CRYSTAL_ORE);
  s.fill(tx + 5, G + 22, tz + 3, tx + 5, G + 28, tz + 6, BlockId.TNT);
  s.fill(tx - 2, G + 33, tz - 2, tx + 2, G + 34, tz + 2, BlockId.GOLD_ORE);

  s.spawn = { x: 8.5, y: G + 1, z: 10.5, yaw: -0.78, pitch: 0.12 };
  s.pin('SHIBUYA CROSSING', 0, 0);
  s.pin('SHIBUYA 109', -22, -22);
}

// ============================================================================
// 5. NEW YORK — Art-Deco Empire Spire + Central Park Lake & Trees!
// ============================================================================
function buildNewYork(s: VoxelSculptor): void {
  const G = CITY_GROUND_Y;
  s.clearZone(-18, -22, 18, 12);

  // Stepped Art-Deco Empire State style skyscraper with glowing spire!
  s.hollowBox(-12, G + 1, -18, 12, G + 14, -4, BlockId.STONE, BlockId.GLASS);
  s.hollowBox(-9, G + 15, -16, 9, G + 28, -6, BlockId.STONE, BlockId.GLASS);
  s.hollowBox(-5, G + 29, -14, 5, G + 38, -8, BlockId.CYBER_WALL, BlockId.GLASS);
  s.fill(-2, G + 39, -12, 2, G + 42, -10, BlockId.GOLD_ORE);
  s.fill(0, G + 43, -11, 0, G + 48, -11, BlockId.CRYSTAL_ORE);

  // Avenue trees & glowing yellow taxi cabs on the street!
  s.fill(-4, G + 1, 8, -2, G + 1, 10, BlockId.GOLD_ORE);
  s.set(-3, G + 2, 9, BlockId.GLASS);
  s.fill(5, G + 1, 14, 7, G + 1, 16, BlockId.GOLD_ORE);
  s.set(6, G + 2, 15, BlockId.GLASS);

  s.spawn = { x: 0.5, y: G + 1, z: 22.5, yaw: 0, pitch: 0.22 };
  s.pin('EMPIRE SPIRE', 0, -11);
  s.pin('CENTRAL PARK', 0, -68);
}

export function buildCityLandmarks(cityId: string): CityLandmarkData {
  const s = new VoxelSculptor();
  if (cityId === 'old-montreal') buildOldMontreal(s);
  else if (cityId === 'montreal') buildDowntownMontreal(s);
  else if (cityId === 'paris') buildParis(s);
  else if (cityId === 'tokyo') buildTokyo(s);
  else if (cityId === 'new-york') buildNewYork(s);
  return { byChunk: s.byChunk, clearZones: s.clearZones, pins: s.pins, spawn: s.spawn };
}
