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
      s.clearBoxes.push([wheel.x - 5, wheel.z - 5, wheel.x + 5, wheel.z + 5]);
      const gy = Math.max(CITY_SEA_Y + 1, getGroundY(wheel.x, wheel.z));
      const cy = gy + 14;
      const r = 10;
      for (let i = 0; i <= 13; i++) {
        const sp = Math.round((1 - i / 13) * 4);
        s.set(wheel.x - sp, gy + 1 + i, wheel.z - 1, BlockId.STONE);
        s.set(wheel.x + sp, gy + 1 + i, wheel.z - 1, BlockId.STONE);
        s.set(wheel.x - sp, gy + 1 + i, wheel.z + 1, BlockId.STONE);
        s.set(wheel.x + sp, gy + 1 + i, wheel.z + 1, BlockId.STONE);
      }
      // Solid connected pixel ring + spokes + glowing gondolas
      for (let a = 0; a < 64; a++) {
        const rad = (a / 64) * Math.PI * 2;
        const wx = Math.round(wheel.x + Math.cos(rad) * r);
        const wy = Math.round(cy + Math.sin(rad) * r);
        s.set(wx, wy, wheel.z, BlockId.CYBER_WALL);
        if (a % 8 === 0) {
          s.set(wx, wy, wheel.z + 1, BlockId.CRYSTAL_ORE);
          for (let sr = 1; sr < r; sr++) {
            s.set(Math.round(wheel.x + Math.cos(rad) * sr), Math.round(cy + Math.sin(rad) * sr), wheel.z, BlockId.STONE);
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

  // 4. Paris: Sculpted 4-Legged Open-Lattice Eiffel Tower at its exact GPS!
  if (city.id === 'paris') {
    const eiffel = findPin('EIFFEL TOWER');
    if (eiffel) {
      s.clearBoxes.push([eiffel.x - 16, eiffel.z - 16, eiffel.x + 16, eiffel.z + 16]);
      const gy = getGroundY(eiffel.x, eiffel.z);
      const totalH = 54;
      for (let h = 0; h <= totalH; h++) {
        const t = h / totalH;
        const spread = Math.max(0, Math.round(Math.pow(1 - t, 1.55) * 13));
        const y = gy + 1 + h;
        if (h < 14) {
          for (const sx of [-1, 1]) {
            for (const sz of [-1, 1]) {
              const thick = h < 6 ? 1 : 0;
              s.fill(
                eiffel.x + sx * spread - thick, y, eiffel.z + sz * spread - thick,
                eiffel.x + sx * spread + thick, y, eiffel.z + sz * spread + thick,
                BlockId.STONE
              );
            }
          }
          if (h === 10) {
            s.fill(eiffel.x - spread, y, eiffel.z - spread, eiffel.x + spread, y, eiffel.z + spread, BlockId.COBBLE);
            s.fill(eiffel.x - spread + 2, y, eiffel.z - spread + 2, eiffel.x + spread - 2, y, eiffel.z + spread - 2, BlockId.AIR);
          }
        } else if (h === 14 || h === 28) {
          const d = spread + 1;
          s.fill(eiffel.x - d, y, eiffel.z - d, eiffel.x + d, y, eiffel.z + d, BlockId.GOLD_ORE);
        } else {
          s.fill(eiffel.x - spread, y, eiffel.z - spread, eiffel.x + spread, y, eiffel.z + spread, h % 5 === 0 ? BlockId.GOLD_ORE : BlockId.STONE);
        }
      }
      s.fill(eiffel.x, gy + totalH + 2, eiffel.z, eiffel.x, gy + totalH + 6, eiffel.z, BlockId.CRYSTAL_ORE);
    }
  }

  return { byChunk: s.byChunk, clearBoxes: s.clearBoxes };
}
