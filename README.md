# VOXEL-SPORE // 2.5D Pixel-Art Voxel Sandbox

> Ultra-optimized browser & mobile voxel sandbox built with the same 2.5D pixel-art sprite-stacking and integer framebuffer rendering techniques as [CYBER-SPORE 207](https://github.com/chernandezweb/cyber-spore-207).

**Live Demo:** https://chernandezweb.github.io/voxel-spore/

## Highlights
- **Crisp Low-Res Pixel Framebuffer**: Nearest-neighbor scaled Canvas 2D with zero `ctx.shadowBlur` and zero `ctx.filter` for 60–144 FPS on desktop and mobile.
- **3D Voxel Sprite-Stacking**: Pre-baked directional 3D voxel models (player, slimes, sporelings, golems, torches) with directional shading, ambient occlusion, 1px dark outlines, and hit-flash silhouettes.
- **Chunked Voxel World**: Flat `Uint8Array` `16×16×10` chunks with procedural hills, lakes, trees, ore veins, bioluminescent Cyber-Spore groves, far-chunk eviction, and compact `localStorage` auto-save.
- **Survival & Creative Modes + Crafting**: Mine blocks, craft planks/torches/cyber-bunker walls/holo-glass/chain-reaction TNT, and explore day/night cyber-bioluminescent lighting.
- **Mobile-First Touch Controls**: Virtual left thumbstick, `MINE / PLACE` toggle, `JUMP` button, direct tap/hold on voxels, and tap-friendly hotbar.

## Controls
- **Desktop**: `WASD` Move · `Space` Jump · `LMB` Mine / Attack · `RMB` or `F` Place · `1-9` / `Scroll` Hotbar · `E` Crafting · `T` Day/Night · `G` Creative/Survival · `M` Audio
- **Mobile**: Left Thumbstick · Tap/Hold Blocks · Toggle `MINE / PLACE` · `JUMP`

## Local Development
```bash
npm install
npm run dev
```
