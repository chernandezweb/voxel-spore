// VOXEL-SPORE // GPS-Exact 3D Landmark Details Overlay
// Places fine 3D details (open-lattice Eiffel Tower, Mount Royal Cross, Biosphere geodesic dome,
// Clock Tower, Ferris Wheel, and harbor boats moored ONLY in verified real water basins!)
// directly at their exact projected GPS coordinates on the 512x512 real-world city grid!
import { BlockId } from './types';
import { CHUNK_SIZE, WORLD_H } from './world';
import { CITY_SEA_Y, VoxelCityMap } from './cityLoader';

export interface CityLandmarkData {
  byChunk: Map<string, number[]>;
  clearBoxes: [number, number, number, number][];
}

class Sculptor {
  byChunk = new Map<string, number[]>();
  clearBoxes: [number, number, number, number][] = [];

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
        for (let x = minX; x <= maxX; x++) this.set(x, y, z, block);
      }
    }
  }

  boat(cx: number, waterY: number, cz: number, dirX: boolean, cruise = false): void {
    const len = cruise ? 6 : 3;
    const halfW = cruise ? 2 : 1;
    for (let i = -len; i <= len; i++) {
      const w = Math.abs(i) === len ? Math.max(0, halfW - 1) : halfW;
      for (let j = -w; j <= w; j++) {
        const bx = dirX ? cx + i : cx + j;
        const bz = dirX ? cz + j : cz + i;
        this.set(bx, waterY, bz, cruise ? BlockId.TNT : BlockId.PLANKS);
        if (Math.abs(j) === w || Math.abs(i) === len) {
          this.set(bx, waterY + 1, bz, cruise ? BlockId.SAND : BlockId.WOOD);
        }
      }
    }
    if (cruise) {
      this.fill(cx - 3, waterY + 1, cz - 1, cx + 2, waterY + 2, cz + 1, BlockId.SAND);
      this.fill(cx - 2, waterY + 2, cz - 1, cx + 1, waterY + 2, cz + 1, BlockId.GLASS);
      this.set(cx, waterY + 3, cz, BlockId.CYBER_WALL);
      this.set(cx, waterY + 4, cz, BlockId.TORCH);
    } else {
      for (let y = 1; y <= 5; y++) this.set(cx, waterY + y, cz, BlockId.WOOD);
      for (let y = 2; y <= 4; y++) {
        this.set(dirX ? cx + 1 : cx, waterY + y, dirX ? cz : cz + 1, BlockId.SAND);
      }
      this.set(cx, waterY + 6, cz, BlockId.TORCH);
    }
  }
}

export function buildCityLandmarks(city: VoxelCityMap): CityLandmarkData {
  const s = new Sculptor();
  const findPin = (substr: string) => city.pins.find(p => p.name.includes(substr));
  const getGroundY = (wx: number, wz: number): number => {
    const gx = wx + city.half;
    const gz = wz + city.half;
    if (gx < 0 || gx >= city.size || gz < 0 || gz >= city.size) return CITY_SEA_Y;
    return city.terrainY[gz * city.size + gx];
  };
  const isOpenWater = (wx: number, wz: number, pad = 6): boolean => {
    for (let dz = -pad; dz <= pad; dz += 2) {
      for (let dx = -pad; dx <= pad; dx += 2) {
        const gx = wx + dx + city.half;
        const gz = wz + dz + city.half;
        if (gx < 0 || gx >= city.size || gz < 0 || gz >= city.size) return false;
        const idx = gz * city.size + gx;
        if (city.surface[idx] !== BlockId.WATER || city.bldgMaxH[idx] > 0) return false;
      }
    }
    return true;
  };

  // 1. Place real boats & river ships ONLY in verified open water basins/rivers!
  let boatsPlaced = 0;
  for (let wz = -city.half + 24; wz < city.half - 24 && boatsPlaced < 14; wz += 28) {
    for (let wx = -city.half + 24; wx < city.half - 24 && boatsPlaced < 14; wx += 32) {
      if (isOpenWater(wx, wz, 7)) {
        s.boat(wx, CITY_SEA_Y, wz, ((wx + wz) & 1) === 0, boatsPlaced % 4 === 0);
        boatsPlaced++;
      }
    }
  }

  // 2. Montreal: Illuminated Mount Royal Cross at the real GPS summit of Mount Royal!
  if (city.id === 'montreal') {
    const cross = findPin('MOUNT ROYAL CROSS');
    if (cross) {
      const baseY = getGroundY(cross.x, cross.z);
      s.fill(cross.x, baseY + 1, cross.z, cross.x, baseY + 15, cross.z, BlockId.CRYSTAL_ORE);
      s.fill(cross.x - 4, baseY + 11, cross.z, cross.x + 4, baseY + 11, cross.z, BlockId.CRYSTAL_ORE);
      s.set(cross.x, baseY + 16, cross.z, BlockId.TORCH);
    }
  }

  // 3. Old Montreal: Clock Tower, La Grande Roue Ferris Wheel & Biosphere Dome at exact GPS!
  if (city.id === 'old-montreal') {
    const clock = findPin('CLOCK TOWER');
    if (clock) {
      s.clearBoxes.push([clock.x - 4, clock.z - 4, clock.x + 4, clock.z + 4]);
      const gy = Math.max(CITY_SEA_Y + 1, getGroundY(clock.x, clock.z));
      s.fill(clock.x - 3, CITY_SEA_Y, clock.z - 3, clock.x + 3, gy, clock.z + 3, BlockId.COBBLE);
      s.fill(clock.x - 2, gy + 1, clock.z - 2, clock.x + 2, gy + 15, clock.z + 2, BlockId.SAND);
      s.fill(clock.x - 1, gy + 16, clock.z - 1, clock.x + 1, gy + 20, clock.z + 1, BlockId.SAND);
      // 4 golden clock faces
      s.set(clock.x, gy + 18, clock.z - 1, BlockId.GOLD_ORE);
      s.set(clock.x, gy + 18, clock.z + 1, BlockId.GOLD_ORE);
      s.set(clock.x - 1, gy + 18, clock.z, BlockId.GOLD_ORE);
      s.set(clock.x + 1, gy + 18, clock.z, BlockId.GOLD_ORE);
      s.set(clock.x, gy + 21, clock.z, BlockId.CRYSTAL_ORE);
      s.set(clock.x, gy + 22, clock.z, BlockId.TORCH);
    }

    const wheel = findPin('GRANDE ROUE');
    if (wheel) {
      s.clearBoxes.push([wheel.x - 6, wheel.z - 6, wheel.x + 6, wheel.z + 6]);
      const gy = Math.max(CITY_SEA_Y + 1, getGroundY(wheel.x, wheel.z));
      s.fill(wheel.x - 5, gy, wheel.z - 3, wheel.x + 5, gy, wheel.z + 3, BlockId.COBBLE);
      const cy = gy + 14;
      const r = 10;
      // Continuous connected A-frame support legs
      for (let i = 0; i <= 14; i++) {
        const sp = Math.round((1 - i / 14) * 4);
        s.fill(wheel.x - sp, gy + i, wheel.z - 1, wheel.x - sp, gy + i + 1, wheel.z - 1, BlockId.SAND);
        s.fill(wheel.x + sp, gy + i, wheel.z - 1, wheel.x + sp, gy + i + 1, wheel.z - 1, BlockId.SAND);
        s.fill(wheel.x - sp, gy + i, wheel.z + 1, wheel.x - sp, gy + i + 1, wheel.z + 1, BlockId.SAND);
        s.fill(wheel.x + sp, gy + i, wheel.z + 1, wheel.x + sp, gy + i + 1, wheel.z + 1, BlockId.SAND);
      }
      s.fill(wheel.x, cy, wheel.z - 1, wheel.x, cy, wheel.z + 1, BlockId.GOLD_ORE);
      // Dense 120-step connected white/sandstone rim + 8 spokes + glowing gondolas
      for (let a = 0; a < 120; a++) {
        const rad = (a / 120) * Math.PI * 2;
        const wx = Math.round(wheel.x + Math.cos(rad) * r);
        const wy = Math.round(cy + Math.sin(rad) * r);
        s.set(wx, wy, wheel.z, BlockId.SAND);
        if (a % 15 === 0) {
          s.set(wx, wy, wheel.z + 1, BlockId.CRYSTAL_ORE);
          for (let sr = 1; sr < r * 2; sr++) {
            const sx = Math.round(wheel.x + Math.cos(rad) * (sr * 0.5));
            const sy = Math.round(cy + Math.sin(rad) * (sr * 0.5));
            s.set(sx, sy, wheel.z, BlockId.STONE);
          }
        }
      }
    }

    const bio = findPin('BIOSPHERE');
    if (bio) {
      s.clearBoxes.push([bio.x - 9, bio.z - 9, bio.x + 9, bio.z + 9]);
      const gy = getGroundY(bio.x, bio.z);
      const br = 8;
      const by = gy + 6;
      for (let dy = -br; dy <= br; dy++) {
        for (let dz = -br; dz <= br; dz++) {
          for (let dx = -br; dx <= br; dx++) {
            const d = Math.hypot(dx, dy, dz);
            if (d >= br - 0.8 && d <= br + 0.4 && by + dy >= gy + 1) {
              const rib = (dx + dy + dz) % 3 === 0;
              s.set(bio.x + dx, by + dy, bio.z + dz, rib ? BlockId.STONE : BlockId.GLASS);
            }
          }
        }
      }
    }
  }

  // 4. Paris: Authentic 68-Block Open-Lattice Bronze Eiffel Tower at its exact GPS!
  if (city.id === 'paris') {
    const eiffel = findPin('EIFFEL TOWER');
    if (eiffel) {
      const cx = eiffel.x;
      const cz = eiffel.z;
      // Clear the entire rotated OSM building:part footprint so zero leftover silos remain!
      s.clearBoxes.push([cx - 24, cz - 24, cx + 24, cz + 24]);
      const gy = getGroundY(cx, cz);

      // Level gravel/stone esplanade under the 4 piers
      for (let dz = -19; dz <= 19; dz++) {
        for (let dx = -19; dx <= 19; dx++) {
          const d = Math.max(Math.abs(dx), Math.abs(dz));
          s.set(cx + dx, gy, cz + dz, d <= 16 ? BlockId.SAND : BlockId.GRASS);
        }
      }

      const totalH = 64;
      // Concave Eiffel curve: 14 at ground -> 8.5 at 1st deck (h=17) -> 4.2 at 2nd deck (h=35) -> 1 at top (h=58)
      const spreadAt = (h: number): number => 1.0 + 13.0 * Math.pow(Math.max(0, 1 - h / 58), 1.65);

      // Stone masonry anchor pedestals under the 4 feet
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const fx = cx + sx * 14;
          const fz = cz + sz * 14;
          s.fill(fx - 2, gy, fz - 2, fx + 2, gy + 2, fz + 2, BlockId.COBBLE);
        }
      }

      for (let h = 2; h <= 58; h++) {
        const y = gy + h;
        const sp = spreadAt(h);
        const isp = Math.round(sp);

        // --- 1st Observation Deck (h = 17..19) with open central void! ---
        if (h >= 17 && h <= 19) {
          const outer = 11;
          const inner = 5;
          for (let dz = -outer; dz <= outer; dz++) {
            for (let dx = -outer; dx <= outer; dx++) {
              const adx = Math.abs(dx);
              const adz = Math.abs(dz);
              if (adx < inner && adz < inner) continue; // open central hole!
              const isRim = adx === outer || adz === outer || adx === inner || adz === inner;
              if (h === 18) {
                s.set(cx + dx, y, cz + dz, isRim && (dx + dz) % 2 === 0 ? BlockId.GOLD_ORE : BlockId.PLANKS);
              } else if (isRim) {
                s.set(cx + dx, y, cz + dz, BlockId.WOOD);
              }
            }
          }
          continue;
        }

        // --- 2nd Observation Deck (h = 35..36) ---
        if (h === 35 || h === 36) {
          const outer = 6;
          for (let dz = -outer; dz <= outer; dz++) {
            for (let dx = -outer; dx <= outer; dx++) {
              const isRim = Math.abs(dx) === outer || Math.abs(dz) === outer;
              if (h === 35) {
                s.set(cx + dx, y, cz + dz, isRim && (dx + dz) % 2 === 0 ? BlockId.GOLD_ORE : BlockId.PLANKS);
              } else if (isRim) {
                s.set(cx + dx, y, cz + dz, BlockId.WOOD);
              }
            }
          }
          continue;
        }

        // --- 4 Slanted Bronze Corner Legs (continuous overlapping girders, NEVER solid pyramid!) ---
        const legHalf = h < 10 ? 1.4 : h < 17 ? 1.1 : h < 35 ? 0.7 : 0.4;
        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) {
            const lx = cx + sx * sp;
            const lz = cz + sz * sp;
            const x0 = Math.round(lx - legHalf);
            const x1 = Math.round(lx + legHalf);
            const z0 = Math.round(lz - legHalf);
            const z1 = Math.round(lz + legHalf);
            for (let bz = z0; bz <= z1; bz++) {
              for (let bx = x0; bx <= x1; bx++) {
                // Hollow out center of wide lower legs for open ironwork feel
                const sparkle = (h % 6 === 0) && bx === Math.round(lx) && bz === Math.round(lz);
                s.set(bx, y, bz, sparkle ? BlockId.GOLD_ORE : BlockId.WOOD);
              }
            }
          }
        }

        // --- Open X-Brace Lattice Webbing between the legs on Upper & Mid sections ---
        if (h > 20 && h < 58 && h % 3 === 0) {
          // Horizontal iron collar ring (hollow inside!)
          for (let i = -isp; i <= isp; i++) {
            if (h > 36 || Math.abs(i) >= isp - 2) {
              s.set(cx + i, y, cz - isp, BlockId.WOOD);
              s.set(cx + i, y, cz + isp, BlockId.WOOD);
              s.set(cx - isp, y, cz + i, BlockId.WOOD);
              s.set(cx + isp, y, cz + i, BlockId.WOOD);
            }
          }
        } else if (h > 36 && h < 58) {
          // Diagonal X-lattice bars on the 4 outer faces (leaves open air gaps so sky shines through!)
          const diag = ((h % 3) - 1) * Math.max(1, isp - 1);
          if (Math.abs(diag) <= isp) {
            s.set(cx + diag, y, cz - isp, BlockId.WOOD);
            s.set(cx - diag, y, cz + isp, BlockId.WOOD);
            s.set(cx - isp, y, cz + diag, BlockId.WOOD);
            s.set(cx + isp, y, cz - diag, BlockId.WOOD);
          }
        }
      }

      // --- Iconic Semicircular Decorative Arches spanning between the 4 lower legs (h = 6..14) ---
      for (let a = -11; a <= 11; a++) {
        const u = a / 11;
        const archH = Math.round(6 + (1 - u * u) * 7.5);
        const sp = Math.round(spreadAt(archH));
        for (let dy = 0; dy <= 1; dy++) {
          const col = dy === 1 ? BlockId.WOOD : BlockId.PLANKS;
          s.set(cx + a, gy + archH + dy, cz - sp, col);
          s.set(cx + a, gy + archH + dy, cz + sp, col);
          s.set(cx - sp, gy + archH + dy, cz + a, col);
          s.set(cx + sp, gy + archH + dy, cz + a, col);
        }
      }

      // --- 3rd Floor Summit Observation Pavilion, Cupola & Tall Broadcast Spire (h = 59..70) ---
      s.fill(cx - 2, gy + 59, cz - 2, cx + 2, gy + 59, cz + 2, BlockId.PLANKS);
      for (let y = gy + 60; y <= gy + 62; y++) {
        for (let dz = -2; dz <= 2; dz++) {
          for (let dx = -2; dx <= 2; dx++) {
            const edge = Math.abs(dx) === 2 || Math.abs(dz) === 2;
            if (!edge) continue;
            const corner = Math.abs(dx) === 2 && Math.abs(dz) === 2;
            s.set(cx + dx, y, cz + dz, corner ? BlockId.WOOD : BlockId.GLASS);
          }
        }
      }
      s.fill(cx - 1, gy + 63, cz - 1, cx + 1, gy + 64, cz + 1, BlockId.WOOD);
      s.set(cx, gy + 65, cz, BlockId.GOLD_ORE);
      // Slender broadcast antenna up to gy + 72!
      s.fill(cx, gy + 66, cz, cx, gy + 71, cz, BlockId.STONE);
      s.set(cx, gy + 72, cz, BlockId.CRYSTAL_ORE);
    }
  }

  return { byChunk: s.byChunk, clearBoxes: s.clearBoxes };
}
