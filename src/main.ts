// VOXEL-SPORE 3D // Entry Point, Pointer Lock, Mobile Drag-Look & HUD Sync
import { VoxelEngine } from './engine';
import { BLOCK_DEFS, CRAFT_RECIPES } from './types';
import { getVoxelAtlas3D } from './pixelArt';
import { soundEngine } from './audio';
import { CITY_PRESETS } from './cityLoader';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const overlayCanvas = document.getElementById('overlay-canvas') as HTMLCanvasElement;
const engine = new VoxelEngine(canvas, overlayCanvas);

// HUD DOM refs
const hudTopLeft = document.getElementById('hud-top-left')!;
const hudTopRight = document.getElementById('hud-top-right')!;
const hudBottom = document.getElementById('hud-bottom')!;
const mobileControls = document.getElementById('mobile-controls')!;
const titleOverlay = document.getElementById('title-overlay')!;
const craftModal = document.getElementById('craft-modal')!;
const craftList = document.getElementById('craft-list')!;
const hotbarSlots = document.getElementById('hotbar-slots')!;
const toastBanner = document.getElementById('toast-banner')!;

const elMode = document.getElementById('hud-mode')!;
const elWorldName = document.getElementById('hud-world-name')!;
const elHpFill = document.getElementById('hud-hp-fill')!;
const elHpText = document.getElementById('hud-hp-text')!;
const elCoords = document.getElementById('hud-coords')!;
const elClock = document.getElementById('hud-clock')!;
const elSelectedName = document.getElementById('hud-selected-name')!;

const cityModal = document.getElementById('city-modal')!;
const titleCityStatus = document.getElementById('title-city-status')!;
const modalCityStatus = document.getElementById('modal-city-status')!;

const mapModal = document.getElementById('map-modal')!;
const bigMapCanvas = document.getElementById('big-map-canvas') as HTMLCanvasElement;
const bigMapCtx = bigMapCanvas.getContext('2d')!;
const mapTitle = document.getElementById('map-title')!;
const mapHoverCoords = document.getElementById('map-hover-coords')!;
let mapOpen = false;
let mapCenterX = 0;
let mapCenterZ = 0;
let mapRadius = 100;

const isTouchDevice = () =>
  'ontouchstart' in window || navigator.maxTouchPoints > 0 || window.innerWidth <= 820;

function updateTouchVisibility() {
  if (!engine.running) return;
  mobileControls.classList.toggle('hidden', !isTouchDevice());
}

let toastTimer = 0;
function showToast(msg: string) {
  toastBanner.textContent = msg;
  toastBanner.classList.remove('hidden');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toastBanner.classList.add('hidden'), 1800);
}

function renderHotbar() {
  const atlas = getVoxelAtlas3D();
  hotbarSlots.innerHTML = '';
  const slots = engine.player.hotbar;
  slots.forEach((slot, idx) => {
    const div = document.createElement('div');
    div.className = 'hotbar-slot' + (idx === engine.player.selectedSlot ? ' selected' : '');
    const keySpan = document.createElement('span');
    keySpan.className = 'slot-key';
    keySpan.textContent = String(idx + 1);
    div.appendChild(keySpan);

    if (slot && slot.count > 0) {
      const img = document.createElement('img');
      img.src = atlas.blockIcons[slot.block];
      img.alt = BLOCK_DEFS[slot.block].name;
      div.appendChild(img);

      const cnt = document.createElement('span');
      cnt.className = 'slot-count';
      cnt.textContent = engine.player.creative ? '∞' : String(slot.count);
      div.appendChild(cnt);
    }

    div.addEventListener('pointerdown', ev => {
      ev.stopPropagation();
      engine.selectSlot(idx);
    });
    hotbarSlots.appendChild(div);
  });

  const active = slots[engine.player.selectedSlot];
  elSelectedName.textContent = active ? BLOCK_DEFS[active.block].name.toUpperCase() : 'EMPTY HAND (MINE)';
}

function renderCraftMenu() {
  const atlas = getVoxelAtlas3D();
  craftList.innerHTML = '';
  for (const r of CRAFT_RECIPES) {
    const row = document.createElement('div');
    row.className = 'craft-row';

    const img = document.createElement('img');
    img.src = atlas.blockIcons[r.result];
    row.appendChild(img);

    const info = document.createElement('div');
    info.className = 'craft-info';
    const name = document.createElement('div');
    name.className = 'craft-name';
    name.textContent = `${BLOCK_DEFS[r.result].name} x${r.count}`;
    const req = document.createElement('div');
    req.className = 'craft-req';
    req.textContent =
      r.ingredients.map(i => `${i.count} ${BLOCK_DEFS[i.block].name}`).join(' + ') + ` · ${r.desc}`;
    info.appendChild(name);
    info.appendChild(req);
    row.appendChild(info);

    const btn = document.createElement('button');
    const ok = engine.canCraft(r);
    btn.className = 'px-btn ' + (ok ? 'emerald' : '');
    btn.textContent = ok ? 'CRAFT' : 'NEED';
    btn.disabled = !ok;
    btn.style.opacity = ok ? '1' : '0.45';
    btn.addEventListener('click', () => {
      if (engine.craft(r.id)) renderCraftMenu();
    });
    row.appendChild(btn);

    craftList.appendChild(row);
  }
}

function toggleCrafting(force?: boolean) {
  engine.craftingOpen = force !== undefined ? force : !engine.craftingOpen;
  craftModal.classList.toggle('hidden', !engine.craftingOpen);
  if (engine.craftingOpen) {
    engine.actionMine = false;
    engine.actionPlace = false;
    if (document.pointerLockElement) document.exitPointerLock?.();
    renderCraftMenu();
  }
}

function updateHud() {
  const p = engine.player;
  elMode.textContent = p.creative ? 'CREATIVE' : 'SURVIVAL';
  elMode.classList.toggle('creative', p.creative);
  elWorldName.textContent = engine.world.city ? engine.world.city.name.toUpperCase() : 'VOXEL-SPORE';

  const hpPct = Math.max(0, Math.min(100, (p.hp / p.maxHp) * 100));
  elHpFill.style.width = `${hpPct}%`;
  elHpFill.style.background = hpPct < 30 ? 'var(--crimson)' : 'var(--emerald)';
  elHpText.textContent = p.creative ? 'CREATIVE FLY' : `HP ${Math.round(p.hp)} / ${p.maxHp}`;

  elCoords.textContent = `X:${Math.floor(p.x)} Y:${Math.floor(p.y)} Z:${Math.floor(p.z)}`;
  const isNight = engine.getNightFactor() > 0.4;
  elClock.textContent = `${isNight ? '☾' : '☀'} ${engine.getClockString()}`;
}

engine.onHudUpdate = updateHud;
engine.onToast = showToast;
engine.onHotbarChange = () => {
  renderHotbar();
  if (engine.craftingOpen) renderCraftMenu();
};

function requestLock() {
  try {
    const res = (canvas.requestPointerLock as (opts?: { unadjustedMovement?: boolean }) => Promise<void> | void)?.({
      unadjustedMovement: true,
    });
    if (res && typeof (res as Promise<void>).catch === 'function') {
      (res as Promise<void>).catch(() => canvas.requestPointerLock?.());
    }
  } catch {
    canvas.requestPointerLock?.();
  }
}

function beginGame(creative: boolean) {
  if (creative && !engine.player.creative) engine.toggleCreative();
  titleOverlay.classList.add('hidden');
  hudTopLeft.classList.remove('hidden');
  hudTopRight.classList.remove('hidden');
  hudBottom.classList.remove('hidden');
  engine.start();
  updateTouchVisibility();
  if (!isTouchDevice()) {
    requestLock();
  }
}

document.getElementById('btn-play')!.addEventListener('click', () => beginGame(false));
document.getElementById('btn-play-creative')!.addEventListener('click', () => beginGame(true));

// Live "Spawn in Any City" Picker (Title Screen & In-Game Modal)
let cityLoading = false;

async function handleCitySpawn(query: string, statusEl: HTMLElement, fromTitle: boolean) {
  if (cityLoading) return;
  const clean = query.trim() || 'Montreal';
  cityLoading = true;
  statusEl.style.color = 'var(--cyan)';
  statusEl.textContent = `LOCATING ${clean.toUpperCase()}...`;
  try {
    await engine.spawnInCity(clean, msg => {
      statusEl.textContent = msg;
    });
    statusEl.textContent = '';
    cityModal.classList.add('hidden');
    engine.craftingOpen = false;
    if (fromTitle) {
      beginGame(true); // Start in Creative Fly Mode so you can explore & fly over the skyline right away!
    } else if (!isTouchDevice()) {
      requestLock();
    }
  } catch (err) {
    statusEl.style.color = 'var(--crimson)';
    statusEl.textContent = err instanceof Error ? err.message : 'Failed to load city';
  } finally {
    cityLoading = false;
  }
}

function populateCityPresets(containerId: string, statusEl: HTMLElement, fromTitle: boolean) {
  const box = document.getElementById(containerId)!;
  box.innerHTML = '';
  for (const preset of CITY_PRESETS) {
    const btn = document.createElement('button');
    btn.className = 'city-chip';
    btn.textContent = preset.name;
    btn.addEventListener('click', () => {
      handleCitySpawn(preset.id, statusEl, fromTitle);
    });
    box.appendChild(btn);
  }
}

populateCityPresets('title-city-presets', titleCityStatus, true);
populateCityPresets('modal-city-presets', modalCityStatus, false);

document.getElementById('btn-city-modal')!.addEventListener('click', () => {
  engine.craftingOpen = true;
  engine.actionMine = false;
  engine.actionPlace = false;
  if (document.pointerLockElement) document.exitPointerLock?.();
  cityModal.classList.remove('hidden');
});

document.getElementById('btn-close-city')!.addEventListener('click', () => {
  cityModal.classList.add('hidden');
  engine.craftingOpen = false;
});

function renderBigMap() {
  const city = engine.world.city;
  const landmarks = engine.world.landmarks;
  if (city) {
    mapCenterX = 0;
    mapCenterZ = 0;
    mapRadius = city.radiusBlocks;
    mapTitle.textContent = `${city.name.toUpperCase()} MAP — CLICK TO TELEPORT`;
  } else {
    mapCenterX = Math.floor(engine.player.x);
    mapCenterZ = Math.floor(engine.player.z);
    mapRadius = 64;
    mapTitle.textContent = 'WORLD MAP — CLICK TO TELEPORT';
  }

  // Render at 2x resolution so map landmark labels are razor-sharp and readable!
  const gridSize = mapRadius * 2 + 1;
  const scale = 2;
  const cw = gridSize * scale;
  const ch = gridSize * scale;
  bigMapCanvas.width = cw;
  bigMapCanvas.height = ch;
  bigMapCtx.imageSmoothingEnabled = false;
  bigMapCtx.fillStyle = '#090d17';
  bigMapCtx.fillRect(0, 0, cw, ch);

  if (city) {
    // 1. Base city map (streets, parks, water, surrounding OSM buildings outside clearZones)
    for (let gz = 0; gz < gridSize; gz++) {
      const wz = gz - mapRadius;
      for (let gx = 0; gx < gridSize; gx++) {
        const wx = gx - mapRadius;
        const idx = gz * gridSize + gx;
        let cleared = false;
        if (landmarks) {
          for (const [x0, z0, x1, z1] of landmarks.clearZones) {
            if (wx >= x0 && wx <= x1 && wz >= z0 && wz <= z1) {
              cleared = true;
              break;
            }
          }
        }
        const bh = cleared ? 0 : city.bldgHeight[idx];
        if (bh > 0) {
          bigMapCtx.fillStyle = bh >= 20 ? '#38e8ff' : bh >= 12 ? '#5a7db8' : '#8596ad';
        } else {
          const g = city.ground[idx] as keyof typeof BLOCK_DEFS;
          bigMapCtx.fillStyle = BLOCK_DEFS[g]?.minimapColor || '#647085';
        }
        bigMapCtx.fillRect(gx * scale, gz * scale, scale, scale);
      }
    }

    // 2. Overlay sculpted 3D landmarks (St. Lawrence River, Piers, Boats, Jacques Cartier Bridge, Mount Royal, Eiffel Tower!)
    if (landmarks) {
      const topYGrid = new Int16Array(gridSize * gridSize);
      const topBGrid = new Uint8Array(gridSize * gridSize);
      for (const [key, arr] of landmarks.byChunk) {
        const [cxStr, czStr] = key.split(',');
        const baseX = parseInt(cxStr, 10) * 16;
        const baseZ = parseInt(czStr, 10) * 16;
        for (let i = 0; i < arr.length; i += 4) {
          const wx = baseX + arr[i];
          const wy = arr[i + 1];
          const wz = baseZ + arr[i + 2];
          const b = arr[i + 3];
          const gx = wx + mapRadius;
          const gz = wz + mapRadius;
          if (gx < 0 || gx >= gridSize || gz < 0 || gz >= gridSize) continue;
          const idx = gz * gridSize + gx;
          if (b !== 0 && wy >= topYGrid[idx]) {
            topYGrid[idx] = wy;
            topBGrid[idx] = b;
          }
        }
      }
      for (let gz = 0; gz < gridSize; gz++) {
        for (let gx = 0; gx < gridSize; gx++) {
          const idx = gz * gridSize + gx;
          const b = topBGrid[idx];
          if (b !== 0) {
            bigMapCtx.fillStyle = BLOCK_DEFS[b as keyof typeof BLOCK_DEFS]?.minimapColor || '#ffffff';
            bigMapCtx.fillRect(gx * scale, gz * scale, scale, scale);
          }
        }
      }
    }
  } else {
    // Wide procedural world terrain radar centered on player
    for (let dz = -mapRadius; dz <= mapRadius; dz++) {
      for (let dx = -mapRadius; dx <= mapRadius; dx++) {
        const wx = mapCenterX + dx;
        const wz = mapCenterZ + dz;
        const topY = engine.world.getTopY(wx, wz);
        const b = engine.world.getBlock(wx, topY, wz);
        bigMapCtx.fillStyle = BLOCK_DEFS[b].minimapColor;
        bigMapCtx.fillRect((dx + mapRadius) * scale, (dz + mapRadius) * scale, scale, scale);
      }
    }
  }

  // Draw nearby mobs
  for (const m of engine.mobs) {
    const mx = (Math.round(m.x - mapCenterX) + mapRadius) * scale;
    const mz = (Math.round(m.z - mapCenterZ) + mapRadius) * scale;
    if (mx >= 0 && mx < cw && mz >= 0 && mz < ch) {
      bigMapCtx.fillStyle = m.hostile ? '#ff4466' : '#22e58a';
      bigMapCtx.fillRect(mx - 2, mz - 2, 4, 4);
    }
  }

  // Draw labeled Landmark Pins directly on the map + build 1-click fast-travel bar!
  const landmarkBar = document.getElementById('map-landmark-bar')!;
  landmarkBar.innerHTML = '';
  if (landmarks && landmarks.pins.length > 0) {
    bigMapCtx.font = 'bold 10px monospace';
    bigMapCtx.textAlign = 'center';
    for (const pin of landmarks.pins) {
      const sx = (pin.x - mapCenterX + mapRadius) * scale;
      const sz = (pin.z - mapCenterZ + mapRadius) * scale;
      // Pin dot
      bigMapCtx.fillStyle = '#090d17';
      bigMapCtx.fillRect(sx - 4, sz - 4, 8, 8);
      bigMapCtx.fillStyle = '#ff4466';
      bigMapCtx.fillRect(sx - 2, sz - 2, 4, 4);
      // Label pill
      const tw = bigMapCtx.measureText(pin.name).width + 8;
      const lx = Math.max(tw * 0.5 + 2, Math.min(cw - tw * 0.5 - 2, sx));
      const ly = Math.max(16, sz - 8);
      bigMapCtx.fillStyle = 'rgba(9, 13, 23, 0.88)';
      bigMapCtx.fillRect(Math.round(lx - tw * 0.5), ly - 10, Math.round(tw), 13);
      bigMapCtx.fillStyle = '#eef4ff';
      bigMapCtx.fillText(pin.name, Math.round(lx), ly);

      // 1-click fast-travel chip below the map
      const btn = document.createElement('button');
      btn.className = 'city-chip';
      btn.textContent = pin.name;
      btn.addEventListener('click', () => {
        engine.teleportTo(pin.x, pin.z);
        toggleBigMap(false);
      });
      landmarkBar.appendChild(btn);
    }
  }

  // Draw player position + look direction arrow
  const px = (Math.round(engine.player.x - mapCenterX) + mapRadius) * scale;
  const pz = (Math.round(engine.player.z - mapCenterZ) + mapRadius) * scale;
  if (px >= 0 && px < cw && pz >= 0 && pz < ch) {
    const lx = Math.round(Math.sin(engine.player.yaw) * 12);
    const lz = Math.round(-Math.cos(engine.player.yaw) * 12);
    bigMapCtx.strokeStyle = '#38e8ff';
    bigMapCtx.lineWidth = 3;
    bigMapCtx.beginPath();
    bigMapCtx.moveTo(px, pz);
    bigMapCtx.lineTo(px + lx, pz + lz);
    bigMapCtx.stroke();

    bigMapCtx.fillStyle = '#090d17';
    bigMapCtx.fillRect(px - 5, pz - 5, 11, 11);
    bigMapCtx.fillStyle = '#ffe066';
    bigMapCtx.fillRect(px - 3, pz - 3, 7, 7);
  }
}

function toggleBigMap(force?: boolean) {
  mapOpen = force !== undefined ? force : !mapOpen;
  mapModal.classList.toggle('hidden', !mapOpen);
  if (mapOpen) {
    engine.craftingOpen = true;
    engine.actionMine = false;
    engine.actionPlace = false;
    craftModal.classList.add('hidden');
    cityModal.classList.add('hidden');
    if (document.pointerLockElement) document.exitPointerLock?.();
    renderBigMap();
  } else {
    engine.craftingOpen = false;
    if (!isTouchDevice() && engine.running) {
      requestLock();
    }
  }
}

function mapEventToWorld(ev: MouseEvent | PointerEvent): { wx: number; wz: number } {
  const rect = bigMapCanvas.getBoundingClientRect();
  const nx = Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(1, rect.width)));
  const nz = Math.max(0, Math.min(1, (ev.clientY - rect.top) / Math.max(1, rect.height)));
  const size = mapRadius * 2 + 1;
  const wx = mapCenterX + Math.floor(nx * size) - mapRadius;
  const wz = mapCenterZ + Math.floor(nz * size) - mapRadius;
  return { wx, wz };
}

bigMapCanvas.addEventListener('pointermove', ev => {
  if (!mapOpen) return;
  const { wx, wz } = mapEventToWorld(ev);
  mapHoverCoords.textContent = `Teleport to X:${wx}  Z:${wz}`;
});

bigMapCanvas.addEventListener('pointerdown', ev => {
  if (!mapOpen) return;
  ev.stopPropagation();
  const { wx, wz } = mapEventToWorld(ev);
  engine.teleportTo(wx, wz);
  toggleBigMap(false);
});

document.getElementById('btn-map')!.addEventListener('click', () => toggleBigMap());
document.getElementById('btn-close-map')!.addEventListener('click', () => toggleBigMap(false));

// Top-Right Action Buttons
document.getElementById('btn-craft')!.addEventListener('click', () => toggleCrafting());
document.getElementById('btn-close-craft')!.addEventListener('click', () => toggleCrafting(false));
document.getElementById('btn-day')!.addEventListener('click', () => engine.toggleDayNight());
document.getElementById('btn-creative')!.addEventListener('click', () => engine.toggleCreative());
document.getElementById('btn-audio')!.addEventListener('click', ev => {
  soundEngine.enabled = !soundEngine.enabled;
  (ev.currentTarget as HTMLButtonElement).textContent = soundEngine.enabled ? 'SFX' : 'MUTE';
});
document.getElementById('btn-reset')!.addEventListener('click', () => engine.resetWorld());

// Mobile Action Buttons
const btnMine = document.getElementById('btn-touch-mine')!;
btnMine.addEventListener('pointerdown', ev => {
  ev.stopPropagation();
  engine.actionMine = true;
});
btnMine.addEventListener('pointerup', () => (engine.actionMine = false));
btnMine.addEventListener('pointercancel', () => (engine.actionMine = false));
btnMine.addEventListener('pointerleave', () => (engine.actionMine = false));

const btnPlace = document.getElementById('btn-touch-place')!;
btnPlace.addEventListener('pointerdown', ev => {
  ev.stopPropagation();
  engine.actionPlace = true;
});
btnPlace.addEventListener('pointerup', () => (engine.actionPlace = false));
btnPlace.addEventListener('pointercancel', () => (engine.actionPlace = false));

document.getElementById('btn-touch-jump')!.addEventListener('pointerdown', ev => {
  ev.stopPropagation();
  engine.triggerJump();
});

// Virtual Left Thumbstick
const joyZone = document.getElementById('joy-zone')!;
const joyKnob = document.getElementById('joy-knob')!;
let joyPointerId: number | null = null;

function updateJoy(clientX: number, clientY: number) {
  const rect = joyZone.getBoundingClientRect();
  const cx = rect.left + rect.width * 0.5;
  const cy = rect.top + rect.height * 0.5;
  const maxR = rect.width * 0.38;
  let dx = clientX - cx;
  let dy = clientY - cy;
  const dist = Math.hypot(dx, dy);
  if (dist > maxR) {
    dx = (dx / dist) * maxR;
    dy = (dy / dist) * maxR;
  }
  joyKnob.style.transform = `translate(${dx}px, ${dy}px)`;
  engine.joy.dx = dx / maxR;
  engine.joy.dy = dy / maxR;
  engine.joy.active = true;
}

joyZone.addEventListener('pointerdown', ev => {
  ev.stopPropagation();
  joyPointerId = ev.pointerId;
  joyZone.setPointerCapture(ev.pointerId);
  updateJoy(ev.clientX, ev.clientY);
});
joyZone.addEventListener('pointermove', ev => {
  if (ev.pointerId !== joyPointerId) return;
  updateJoy(ev.clientX, ev.clientY);
});
function releaseJoy(ev: PointerEvent) {
  if (ev.pointerId !== joyPointerId) return;
  joyPointerId = null;
  engine.joy.active = false;
  engine.joy.dx = 0;
  engine.joy.dy = 0;
  joyKnob.style.transform = 'translate(0px, 0px)';
}
joyZone.addEventListener('pointerup', releaseJoy);
joyZone.addEventListener('pointercancel', releaseJoy);

// Desktop Pointer Lock + Mobile Touch Drag-to-Look on Canvas!
let lookPointerId: number | null = null;
let lastLookX = 0;
let lastLookY = 0;
let ignoreLockEvents = 0;

document.addEventListener('pointerlockchange', () => {
  engine.pointerLocked = document.pointerLockElement === canvas;
  lookPointerId = null;
  if (engine.pointerLocked) {
    // Discard the initial OS cursor-recenter jump events right after locking
    ignoreLockEvents = 2;
  } else {
    engine.actionMine = false;
    engine.actionPlace = false;
  }
});

canvas.addEventListener('contextmenu', ev => ev.preventDefault());

canvas.addEventListener('pointerdown', ev => {
  if (!engine.running || engine.craftingOpen) return;

  if (ev.pointerType === 'mouse') {
    if (!engine.pointerLocked) {
      requestLock();
    }
    if (ev.button === 2) {
      engine.actionPlace = true;
    } else if (ev.button === 0) {
      engine.actionMine = true;
    }
    if (!engine.pointerLocked) {
      lookPointerId = ev.pointerId;
      lastLookX = ev.clientX;
      lastLookY = ev.clientY;
    }
  } else {
    // Touch drag anywhere on canvas rotates the 3D camera!
    lookPointerId = ev.pointerId;
    lastLookX = ev.clientX;
    lastLookY = ev.clientY;
    canvas.setPointerCapture(ev.pointerId);
  }
});

window.addEventListener('mousemove', ev => {
  if (!engine.running || engine.craftingOpen || !engine.pointerLocked) return;
  if (ignoreLockEvents > 0) {
    ignoreLockEvents--;
    return;
  }
  const mx = ev.movementX;
  const my = ev.movementY;
  // Reject bogus Chromium/Windows Pointer Lock recenter spikes (>220px in a single event)
  if (Math.abs(mx) > 220 || Math.abs(my) > 220) return;
  const clampedX = Math.max(-90, Math.min(90, mx));
  const clampedY = Math.max(-90, Math.min(90, my));
  engine.rotateLook(clampedX * 0.0026, clampedY * 0.0026);
});

canvas.addEventListener('pointermove', ev => {
  if (!engine.running || engine.craftingOpen) return;
  if (ev.pointerId === lookPointerId && !engine.pointerLocked) {
    const dx = ev.clientX - lastLookX;
    const dy = ev.clientY - lastLookY;
    lastLookX = ev.clientX;
    lastLookY = ev.clientY;
    const sens = ev.pointerType === 'touch' ? 0.0065 : 0.004;
    engine.rotateLook(dx * sens, dy * sens);
  }
});

window.addEventListener('pointerup', ev => {
  if (ev.pointerType === 'mouse') {
    engine.actionMine = false;
    engine.actionPlace = false;
  }
  if (ev.pointerId === lookPointerId) {
    lookPointerId = null;
  }
});
canvas.addEventListener('pointercancel', ev => {
  if (ev.pointerId === lookPointerId) lookPointerId = null;
});

// Keyboard Controls
window.addEventListener('keydown', ev => {
  if (!engine.running) return;
  if (document.activeElement?.tagName === 'INPUT') return;
  engine.keys.add(ev.code);

  if (ev.code === 'Space') {
    ev.preventDefault();
    if (!engine.player.flying) engine.triggerJump();
  } else if (ev.code === 'KeyM') {
    toggleBigMap();
  } else if (ev.code === 'KeyE' || ev.code === 'KeyC') {
    if (mapOpen) toggleBigMap(false);
    toggleCrafting();
  } else if (ev.code === 'Escape') {
    if (mapOpen) toggleBigMap(false);
    else if (engine.craftingOpen) toggleCrafting(false);
  } else if (ev.code === 'KeyT') {
    engine.toggleDayNight();
  } else if (ev.code === 'KeyG') {
    engine.toggleCreative();
  } else if (ev.code.startsWith('Digit')) {
    const n = parseInt(ev.code.slice(5), 10);
    if (n >= 1 && n <= 9) engine.selectSlot(n - 1);
  }
});

window.addEventListener('keyup', ev => {
  engine.keys.delete(ev.code);
});

window.addEventListener(
  'wheel',
  ev => {
    if (!engine.running || engine.craftingOpen) return;
    const len = engine.player.hotbar.length;
    const dir = ev.deltaY > 0 ? 1 : -1;
    engine.selectSlot((engine.player.selectedSlot + dir + len) % len);
  },
  { passive: true }
);

window.addEventListener('resize', () => {
  engine.handleResize();
  updateTouchVisibility();
});

// Start live 3D orbiting preview behind title screen
engine.start();
engine.running = false;
