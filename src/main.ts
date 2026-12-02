// VOXEL-SPORE // Entry Point, HUD Sync, Crafting UI & Mobile Touch Controls
import { VoxelEngine } from './engine';
import { BLOCK_DEFS, CRAFT_RECIPES } from './types';
import { getVoxelAtlas } from './pixelArt';
import { soundEngine } from './audio';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const engine = new VoxelEngine(canvas);

// HUD DOM refs
const hudTopLeft = document.getElementById('hud-top-left')!;
const hudTopRight = document.getElementById('hud-top-right')!;
const hudBottom = document.getElementById('hud-bottom')!;
const mobileControls = document.getElementById('mobile-controls')!;
const titleOverlay = document.getElementById('title-overlay')!;
const craftModal = document.getElementById('craft-modal')!;
const craftList = document.getElementById('craft-list')!;
const hotbarSlots = document.getElementById('hotbar-slots')!;

const elMode = document.getElementById('hud-mode')!;
const elFps = document.getElementById('hud-fps')!;
const elHpFill = document.getElementById('hud-hp-fill')!;
const elHpText = document.getElementById('hud-hp-text')!;
const elCoords = document.getElementById('hud-coords')!;
const elClock = document.getElementById('hud-clock')!;
const elSelectedName = document.getElementById('hud-selected-name')!;
const btnTouchMode = document.getElementById('btn-touch-mode')!;

const isTouchDevice = () =>
  'ontouchstart' in window || navigator.maxTouchPoints > 0 || window.innerWidth <= 820;

function updateTouchVisibility() {
  if (!engine.running) return;
  mobileControls.classList.toggle('hidden', !isTouchDevice());
}

function renderHotbar() {
  const atlas = getVoxelAtlas();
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
      img.src = atlas.blocks[slot.block].iconUrl;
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
  const atlas = getVoxelAtlas();
  craftList.innerHTML = '';
  for (const r of CRAFT_RECIPES) {
    const row = document.createElement('div');
    row.className = 'craft-row';

    const img = document.createElement('img');
    img.src = atlas.blocks[r.result].iconUrl;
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
    engine.pointer.left = false;
    engine.pointer.right = false;
    renderCraftMenu();
  }
}

function updateHud() {
  const p = engine.player;
  elMode.textContent = p.creative ? 'CREATIVE' : 'SURVIVAL';
  elMode.classList.toggle('creative', p.creative);
  elFps.textContent = `${engine.fps} FPS`;

  const hpPct = Math.max(0, Math.min(100, (p.hp / p.maxHp) * 100));
  elHpFill.style.width = `${hpPct}%`;
  elHpFill.style.background = hpPct < 30 ? 'var(--crimson)' : 'var(--emerald)';
  elHpText.textContent = p.creative ? 'INVINCIBLE' : `HP ${Math.round(p.hp)} / ${p.maxHp}`;

  elCoords.textContent = `X:${Math.floor(p.x)} Y:${Math.floor(p.y)} Z:${Math.floor(p.z)}`;
  const isNight = engine.getNightFactor() > 0.4;
  elClock.textContent = `${isNight ? '☾' : '☀'} ${engine.getClockString()}`;
}

function syncTouchModeButton() {
  if (engine.buildMode === 'mine') {
    btnTouchMode.textContent = '⛏ MINE';
    btnTouchMode.className = 'touch-btn mine-active';
  } else {
    btnTouchMode.textContent = '▣ PLACE';
    btnTouchMode.className = 'touch-btn place-active';
  }
}

engine.onHudUpdate = updateHud;
engine.onHotbarChange = () => {
  renderHotbar();
  if (engine.craftingOpen) renderCraftMenu();
};

// Start Game Buttons
function beginGame(creative: boolean) {
  if (creative && !engine.player.creative) engine.toggleCreative();
  titleOverlay.classList.add('hidden');
  hudTopLeft.classList.remove('hidden');
  hudTopRight.classList.remove('hidden');
  hudBottom.classList.remove('hidden');
  engine.start();
  updateTouchVisibility();
}

document.getElementById('btn-play')!.addEventListener('click', () => beginGame(false));
document.getElementById('btn-play-creative')!.addEventListener('click', () => beginGame(true));

// Top-Right Action Buttons
document.getElementById('btn-craft')!.addEventListener('click', () => toggleCrafting());
document.getElementById('btn-close-craft')!.addEventListener('click', () => toggleCrafting(false));
document.getElementById('btn-day')!.addEventListener('click', () => engine.toggleDayNight());
document.getElementById('btn-creative')!.addEventListener('click', () => engine.toggleCreative());
document.getElementById('btn-audio')!.addEventListener('click', ev => {
  soundEngine.enabled = !soundEngine.enabled;
  (ev.currentTarget as HTMLButtonElement).textContent = soundEngine.enabled ? 'SFX' : 'MUTE';
});
document.getElementById('btn-reset')!.addEventListener('click', () => {
  engine.resetWorld();
});

// Mobile Buttons
btnTouchMode.addEventListener('pointerdown', ev => {
  ev.stopPropagation();
  engine.buildMode = engine.buildMode === 'mine' ? 'place' : 'mine';
  syncTouchModeButton();
});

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

// Canvas Pointer Controls (Mouse + Touch Tap/Hold on Voxels!)
let canvasPointerId: number | null = null;

canvas.addEventListener('contextmenu', ev => ev.preventDefault());

canvas.addEventListener('pointerdown', ev => {
  if (!engine.running || engine.craftingOpen) return;
  canvasPointerId = ev.pointerId;
  engine.pointer.x = ev.clientX;
  engine.pointer.y = ev.clientY;
  engine.pointer.active = true;
  if (ev.button === 2) {
    engine.pointer.right = true;
  } else {
    engine.pointer.left = true;
  }
});

canvas.addEventListener('pointermove', ev => {
  if (ev.pointerType === 'mouse' || ev.pointerId === canvasPointerId) {
    engine.pointer.x = ev.clientX;
    engine.pointer.y = ev.clientY;
    engine.pointer.active = true;
  }
});

window.addEventListener('pointerup', ev => {
  if (ev.pointerId === canvasPointerId || ev.pointerType === 'mouse') {
    engine.pointer.left = false;
    engine.pointer.right = false;
    if (ev.pointerType !== 'mouse') engine.pointer.active = false;
    canvasPointerId = null;
  }
});

// Keyboard Controls
window.addEventListener('keydown', ev => {
  if (!engine.running) return;
  engine.keys.add(ev.code);

  if (ev.code === 'Space') {
    ev.preventDefault();
    engine.triggerJump();
  } else if (ev.code === 'KeyE' || ev.code === 'KeyC') {
    toggleCrafting();
  } else if (ev.code === 'Escape' && engine.craftingOpen) {
    toggleCrafting(false);
  } else if (ev.code === 'KeyT') {
    engine.toggleDayNight();
  } else if (ev.code === 'KeyG') {
    engine.toggleCreative();
  } else if (ev.code === 'KeyM') {
    soundEngine.enabled = !soundEngine.enabled;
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

// Render a live preview frame of the voxel world behind the title card!
engine.start();
engine.running = false;
