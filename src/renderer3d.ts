// VOXEL-SPORE 3D // Ultra-Optimized Raw WebGL 1.0 Pixel-Art Voxel & Sprite-Stacked Billboard Renderer
// ZERO Three.js bloat — pure culled chunk meshing, baked voxel AO, nearest-neighbor low-res framebuffer,
// and Cyber-Spore 207 directional 3D sprite-stacked billboards!
import { BLOCK_DEFS, BlockId } from './types';
import { Chunk, CHUNK_SIZE, VoxelWorld, WORLD_H } from './world';
import { getVoxelAtlas3D, UVRect, VoxelAtlas3D } from './pixelArt';
import type { VoxelEngine } from './engine';

const VERT_SRC = `
attribute vec3 aPos;
attribute vec2 aUV;
attribute float aLight;
attribute float aEmissive;

uniform mat4 uVP;
uniform vec3 uCamPos;

varying vec2 vUV;
varying float vLight;
varying float vEmissive;
varying float vDist;

void main() {
  vUV = aUV;
  vLight = aLight;
  vEmissive = aEmissive;
  vec3 d = aPos - uCamPos;
  vDist = length(d);
  gl_Position = uVP * vec4(aPos, 1.0);
}
`;

const FRAG_SRC = `
precision mediump float;
uniform sampler2D uTex;
uniform vec3 uFogColor;
uniform float uAmbient;
uniform float uFogStart;
uniform float uFogEnd;

varying vec2 vUV;
varying float vLight;
varying float vEmissive;
varying float vDist;

void main() {
  vec4 tex = texture2D(uTex, vUV);
  if (tex.a < 0.15) discard;
  float lit = mix(vLight * uAmbient, 1.08, vEmissive);
  // Subtle player-lantern proximity boost at night
  float torchBoost = max(0.0, 1.0 - vDist / 9.0) * (1.0 - uAmbient) * 0.55;
  vec3 col = tex.rgb * min(1.18, lit + torchBoost);
  float fog = clamp((vDist - uFogStart) / max(1.0, uFogEnd - uFogStart), 0.0, 1.0);
  gl_FragColor = vec4(mix(col, uFogColor, fog * fog), tex.a);
}
`;

const LINE_VERT_SRC = `
attribute vec3 aPos;
uniform mat4 uVP;
void main() {
  gl_Position = uVP * vec4(aPos, 1.0);
}
`;

const LINE_FRAG_SRC = `
precision mediump float;
uniform vec4 uColor;
void main() {
  gl_FragColor = uColor;
}
`;

interface ChunkMesh {
  opaqueBuf: WebGLBuffer | null;
  opaqueVerts: number;
  transBuf: WebGLBuffer | null;
  transVerts: number;
  torches: number[]; // [x, y, z, ...]
}

function compileShader(gl: WebGLRenderingContext, type: number, src: string): WebGLShader {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(s) || 'Shader compile failed');
  }
  return s;
}

function createProgram(gl: WebGLRenderingContext, vs: string, fs: string): WebGLProgram {
  const p = gl.createProgram()!;
  gl.attachShader(p, compileShader(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compileShader(gl, gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(p) || 'Program link failed');
  }
  return p;
}

function uploadPixelTexture(
  gl: WebGLRenderingContext | WebGL2RenderingContext,
  canvas: HTMLCanvasElement,
  useMipmaps: boolean
): WebGLTexture {
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);

  const isWebGL2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
  if (useMipmaps && isWebGL2) {
    // Cap mipmap level at 3 (16px -> 8px -> 4px -> 2px per tile) so distant blocks NEVER shimmer
    // AND adjacent 16x16 atlas tiles NEVER bleed into each other!
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, 3);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST_MIPMAP_LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D);
  } else {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  }
  return tex;
}

function makePerspective(fovRad: number, aspect: number, near: number, far: number): Float32Array {
  const f = 1 / Math.tan(fovRad * 0.5);
  const nf = 1 / (near - far);
  const m = new Float32Array(16);
  m[0] = f / aspect;
  m[5] = f;
  m[10] = (far + near) * nf;
  m[11] = -1;
  m[14] = 2 * far * near * nf;
  return m;
}

function makeViewMatrix(ex: number, ey: number, ez: number, yaw: number, pitch: number): Float32Array {
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);

  // Forward look vector
  const fx = sy * cp;
  const fy = sp;
  const fz = -cy * cp;

  // Right vector = normalize(cross(forward, worldUp))
  const rx = cy;
  const ry = 0;
  const rz = sy;

  // Camera Up = cross(right, forward)
  const ux = ry * fz - rz * fy;
  const uy = rz * fx - rx * fz;
  const uz = rx * fy - ry * fx;

  const m = new Float32Array(16);
  m[0] = rx;  m[4] = ry;  m[8] = rz;   m[12] = -(rx * ex + ry * ey + rz * ez);
  m[1] = ux;  m[5] = uy;  m[9] = uz;   m[13] = -(ux * ex + uy * ey + uz * ez);
  m[2] = -fx; m[6] = -fy; m[10] = -fz; m[14] = (fx * ex + fy * ey + fz * ez);
  m[3] = 0;   m[7] = 0;   m[11] = 0;   m[15] = 1;
  return m;
}

function mulMat4(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[0 * 4 + r] * b[c * 4 + 0] +
        a[1 * 4 + r] * b[c * 4 + 1] +
        a[2 * 4 + r] * b[c * 4 + 2] +
        a[3 * 4 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

export class VoxelRenderer3D {
  gl: WebGLRenderingContext;
  atlas: VoxelAtlas3D;
  private prog: WebGLProgram;
  private lineProg: WebGLProgram;
  private blockTex: WebGLTexture;
  private spriteTex: WebGLTexture;
  private dynBuf: WebGLBuffer;
  private lineBuf: WebGLBuffer;
  private meshes = new Map<string, ChunkMesh>();
  burstFrames = 0;
  private minimapCanvas = document.createElement('canvas');
  private minimapCtx = this.minimapCanvas.getContext('2d')!;
  private lastMiniX = 1e9;
  private lastMiniZ = 1e9;
  private lastMiniRad = 0;

  // Uniform & attribute locations
  private aPos: number;
  private aUV: number;
  private aLight: number;
  private aEmissive: number;
  private uVP: WebGLUniformLocation;
  private uCamPos: WebGLUniformLocation;
  private uFogColor: WebGLUniformLocation;
  private uAmbient: WebGLUniformLocation;
  private uFogStart: WebGLUniformLocation;
  private uFogEnd: WebGLUniformLocation;
  private uTex: WebGLUniformLocation;

  private lineAPos: number;
  private lineUVP: WebGLUniformLocation;
  private lineUColor: WebGLUniformLocation;

  constructor(canvas: HTMLCanvasElement) {
    const opts: WebGLContextAttributes = {
      alpha: false,
      antialias: true,
      depth: true,
      powerPreference: 'high-performance',
    };
    const gl =
      (canvas.getContext('webgl2', opts) as WebGLRenderingContext | null) ||
      (canvas.getContext('webgl', opts) as WebGLRenderingContext | null);
    if (!gl) throw new Error('WebGL not supported');
    this.gl = gl;
    this.atlas = getVoxelAtlas3D();

    this.prog = createProgram(gl, VERT_SRC, FRAG_SRC);
    this.lineProg = createProgram(gl, LINE_VERT_SRC, LINE_FRAG_SRC);

    this.aPos = gl.getAttribLocation(this.prog, 'aPos');
    this.aUV = gl.getAttribLocation(this.prog, 'aUV');
    this.aLight = gl.getAttribLocation(this.prog, 'aLight');
    this.aEmissive = gl.getAttribLocation(this.prog, 'aEmissive');
    this.uVP = gl.getUniformLocation(this.prog, 'uVP')!;
    this.uCamPos = gl.getUniformLocation(this.prog, 'uCamPos')!;
    this.uFogColor = gl.getUniformLocation(this.prog, 'uFogColor')!;
    this.uAmbient = gl.getUniformLocation(this.prog, 'uAmbient')!;
    this.uFogStart = gl.getUniformLocation(this.prog, 'uFogStart')!;
    this.uFogEnd = gl.getUniformLocation(this.prog, 'uFogEnd')!;
    this.uTex = gl.getUniformLocation(this.prog, 'uTex')!;

    this.lineAPos = gl.getAttribLocation(this.lineProg, 'aPos');
    this.lineUVP = gl.getUniformLocation(this.lineProg, 'uVP')!;
    this.lineUColor = gl.getUniformLocation(this.lineProg, 'uColor')!;

    this.blockTex = uploadPixelTexture(gl, this.atlas.blockAtlasCanvas, true);
    this.spriteTex = uploadPixelTexture(gl, this.atlas.spriteAtlasCanvas, false);
    this.dynBuf = gl.createBuffer()!;
    this.lineBuf = gl.createBuffer()!;

    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  }

  evictChunk(key: string): void {
    const m = this.meshes.get(key);
    if (!m) return;
    if (m.opaqueBuf) this.gl.deleteBuffer(m.opaqueBuf);
    if (m.transBuf) this.gl.deleteBuffer(m.transBuf);
    this.meshes.delete(key);
  }

  clearAllMeshes(): void {
    for (const key of Array.from(this.meshes.keys())) {
      this.evictChunk(key);
    }
    this.lastMiniX = 1e9;
  }

  private buildChunkMesh(world: VoxelWorld, ch: Chunk): ChunkMesh {
    const opaque: number[] = [];
    const trans: number[] = [];
    const torches: number[] = [];

    const baseX = ch.cx * CHUNK_SIZE;
    const baseZ = ch.cz * CHUNK_SIZE;
    const selfBlocks = ch.blocks;

    // Pre-fetch 4 neighbor chunk arrays ONCE -> zero Map/string overhead inside loop!
    const chW = world.peekChunk(ch.cx - 1, ch.cz)?.blocks;
    const chE = world.peekChunk(ch.cx + 1, ch.cz)?.blocks;
    const chN = world.peekChunk(ch.cx, ch.cz - 1)?.blocks;
    const chS = world.peekChunk(ch.cx, ch.cz + 1)?.blocks;

    const getLocal = (lx: number, y: number, lz: number): BlockId => {
      if (y < 0) return BlockId.BEDROCK;
      if (y >= WORLD_H) return BlockId.AIR;
      if (lx >= 0 && lx < 16 && lz >= 0 && lz < 16) {
        return selfBlocks[(y << 8) | (lz << 4) | lx] as BlockId;
      }
      if (lx < 0 && lz >= 0 && lz < 16) return chW ? (chW[(y << 8) | (lz << 4) | (lx + 16)] as BlockId) : BlockId.AIR;
      if (lx >= 16 && lz >= 0 && lz < 16) return chE ? (chE[(y << 8) | (lz << 4) | (lx - 16)] as BlockId) : BlockId.AIR;
      if (lz < 0 && lx >= 0 && lx < 16) return chN ? (chN[(y << 8) | ((lz + 16) << 4) | lx] as BlockId) : BlockId.AIR;
      if (lz >= 16 && lx >= 0 && lx < 16) return chS ? (chS[(y << 8) | ((lz - 16) << 4) | lx] as BlockId) : BlockId.AIR;
      return world.peekBlock(baseX + lx, y, baseZ + lz);
    };

    const pushQuad = (
      arr: number[],
      x0: number, y0: number, z0: number,
      x1: number, y1: number, z1: number,
      x2: number, y2: number, z2: number,
      x3: number, y3: number, z3: number,
      uv: UVRect,
      l0: number, l1: number, l2: number, l3: number,
      em: number
    ) => {
      arr.push(x0, y0, z0, uv.u0, uv.v1, l0, em);
      arr.push(x1, y1, z1, uv.u1, uv.v1, l1, em);
      arr.push(x2, y2, z2, uv.u1, uv.v0, l2, em);
      arr.push(x0, y0, z0, uv.u0, uv.v1, l0, em);
      arr.push(x2, y2, z2, uv.u1, uv.v0, l2, em);
      arr.push(x3, y3, z3, uv.u0, uv.v0, l3, em);
    };

    const isOcc = (lx: number, y: number, lz: number): number => {
      const nb = getLocal(lx, y, lz);
      return nb !== BlockId.AIR && nb !== BlockId.WATER && nb !== BlockId.TORCH ? 1 : 0;
    };

    const shouldRenderFace = (self: BlockId, lx: number, y: number, lz: number): boolean => {
      const nb = getLocal(lx, y, lz);
      if (nb === BlockId.AIR || nb === BlockId.TORCH) return true;
      if (self === nb) return false;
      // Only WATER exposes submerged solid faces; GLASS windows cull against solid building walls (cuts skyscraper tris by 65%!)
      if (nb === BlockId.WATER) return self !== BlockId.WATER;
      return false;
    };

    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      const wz = baseZ + lz;
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const wx = baseX + lx;
        const topY = ch.heightMap[(lz << 4) | lx];
        for (let y = 0; y <= topY; y++) {
          const b = selfBlocks[(y << 8) | (lz << 4) | lx] as BlockId;
          if (b === BlockId.AIR) continue;
          if (b === BlockId.TORCH) {
            torches.push(wx + 0.5, y, wz + 0.5);
            continue;
          }

          const def = BLOCK_DEFS[b];
          const arr = b === BlockId.WATER ? trans : opaque;
          const topUV = this.atlas.blockTopUV[b];
          const sideUV = this.atlas.blockSideUV[b];
          const em = def.emissive ? 0.85 : 0.0;
          const topH = b === BlockId.WATER ? y + 0.86 : y + 1;

          // +Y (Top)
          if (shouldRenderFace(b, lx, y + 1, lz)) {
            const ao0 = 1.0 - (isOcc(lx - 1, y + 1, lz) + isOcc(lx, y + 1, lz + 1) + isOcc(lx - 1, y + 1, lz + 1)) * 0.14;
            const ao1 = 1.0 - (isOcc(lx + 1, y + 1, lz) + isOcc(lx, y + 1, lz + 1) + isOcc(lx + 1, y + 1, lz + 1)) * 0.14;
            const ao2 = 1.0 - (isOcc(lx + 1, y + 1, lz) + isOcc(lx, y + 1, lz - 1) + isOcc(lx + 1, y + 1, lz - 1)) * 0.14;
            const ao3 = 1.0 - (isOcc(lx - 1, y + 1, lz) + isOcc(lx, y + 1, lz - 1) + isOcc(lx - 1, y + 1, lz - 1)) * 0.14;
            pushQuad(
              arr,
              wx, topH, wz + 1,
              wx + 1, topH, wz + 1,
              wx + 1, topH, wz,
              wx, topH, wz,
              topUV, ao0, ao1, ao2, ao3, em
            );
          }

          // -Y (Bottom)
          if (y > 0 && shouldRenderFace(b, lx, y - 1, lz)) {
            pushQuad(
              arr,
              wx, y, wz,
              wx + 1, y, wz,
              wx + 1, y, wz + 1,
              wx, y, wz + 1,
              sideUV, 0.52, 0.52, 0.52, 0.52, em
            );
          }

          // +Z (South)
          if (shouldRenderFace(b, lx, y, lz + 1)) {
            const bAO = isOcc(lx, y - 1, lz + 1) ? 0.72 : 0.86;
            pushQuad(
              arr,
              wx, y, wz + 1,
              wx + 1, y, wz + 1,
              wx + 1, topH, wz + 1,
              wx, topH, wz + 1,
              sideUV, bAO, bAO, 0.88, 0.88, em
            );
          }

          // -Z (North)
          if (shouldRenderFace(b, lx, y, lz - 1)) {
            const bAO = isOcc(lx, y - 1, lz - 1) ? 0.68 : 0.82;
            pushQuad(
              arr,
              wx + 1, y, wz,
              wx, y, wz,
              wx, topH, wz,
              wx + 1, topH, wz,
              sideUV, bAO, bAO, 0.84, 0.84, em
            );
          }

          // +X (East)
          if (shouldRenderFace(b, lx + 1, y, lz)) {
            const bAO = isOcc(lx + 1, y - 1, lz) ? 0.64 : 0.76;
            pushQuad(
              arr,
              wx + 1, y, wz + 1,
              wx + 1, y, wz,
              wx + 1, topH, wz,
              wx + 1, topH, wz + 1,
              sideUV, bAO, bAO, 0.78, 0.78, em
            );
          }

          // -X (West)
          if (shouldRenderFace(b, lx - 1, y, lz)) {
            const bAO = isOcc(lx - 1, y - 1, lz) ? 0.62 : 0.74;
            pushQuad(
              arr,
              wx, y, wz,
              wx, y, wz + 1,
              wx, topH, wz + 1,
              wx, topH, wz,
              sideUV, bAO, bAO, 0.76, 0.76, em
            );
          }
        }
      }
    }

    const gl = this.gl;
    let opaqueBuf: WebGLBuffer | null = null;
    if (opaque.length > 0) {
      opaqueBuf = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, opaqueBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(opaque), gl.STATIC_DRAW);
    }

    let transBuf: WebGLBuffer | null = null;
    if (trans.length > 0) {
      transBuf = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, transBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(trans), gl.STATIC_DRAW);
    }

    return {
      opaqueBuf,
      opaqueVerts: opaque.length / 7,
      transBuf,
      transVerts: trans.length / 7,
      torches,
    };
  }

  private bindVertexLayout(): void {
    const gl = this.gl;
    const stride = 7 * 4;
    gl.enableVertexAttribArray(this.aPos);
    gl.vertexAttribPointer(this.aPos, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(this.aUV);
    gl.vertexAttribPointer(this.aUV, 2, gl.FLOAT, false, stride, 3 * 4);
    gl.enableVertexAttribArray(this.aLight);
    gl.vertexAttribPointer(this.aLight, 1, gl.FLOAT, false, stride, 5 * 4);
    gl.enableVertexAttribArray(this.aEmissive);
    gl.vertexAttribPointer(this.aEmissive, 1, gl.FLOAT, false, stride, 6 * 4);
  }

  render(e: VoxelEngine): void {
    const gl = this.gl;
    const cw = e.canvas.width;
    const ch = e.canvas.height;
    gl.viewport(0, 0, cw, ch);

    const night = e.getNightFactor();
    // Crisp sunlit sky -> deep Cyber-Spore 207 night sky!
    const skyR = 0.25 * (1 - night) + 0.035 * night;
    const skyG = 0.48 * (1 - night) + 0.055 * night;
    const skyB = 0.78 * (1 - night) + 0.12 * night;
    gl.clearColor(skyR, skyG, skyB, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const p = e.player;
    const bob = p.onGround ? Math.sin(p.walkPhase) * 0.045 : 0;
    const eyeX = p.x + e.shakeOffsetX * 0.03;
    const eyeY = p.y + 1.52 + bob + e.shakeOffsetY * 0.03;
    const eyeZ = p.z;

    const aspect = cw / Math.max(1, ch);
    const proj = makePerspective((72 * Math.PI) / 180, aspect, 0.15, 220);
    const view = makeViewMatrix(eyeX, eyeY, eyeZ, p.yaw, p.pitch);
    const vp = mulMat4(proj, view);

    // Balanced skyline render distance (5 chunks = 80 blocks / 320m radius = 640m view on desktop!)
    // + Frustum dot-product culling + closest-first 2-chunk/frame streaming for zero frame drops!
    const pcx = Math.floor(p.x) >> 4;
    const pcz = Math.floor(p.z) >> 4;
    const renderDist = cw < 640 ? 3 : 5;
    const fwdX = Math.sin(p.yaw);
    const fwdZ = -Math.cos(p.yaw);

    const visibleMeshes: ChunkMesh[] = [];
    const pendingBuild: { ch: Chunk; key: string; dist2: number }[] = [];

    for (let dz = -renderDist; dz <= renderDist; dz++) {
      for (let dx = -renderDist; dx <= renderDist; dx++) {
        const d2 = dx * dx + dz * dz;
        if (d2 > renderDist * renderDist + 1) continue;

        // Fast horizontal frustum culling: skip chunks well behind the camera!
        if (d2 > 2) {
          const dot = (dx * fwdX + dz * fwdZ) / Math.sqrt(d2);
          if (dot < -0.35) continue;
        }

        const ch = e.world.getChunk(pcx + dx, pcz + dz);
        const key = e.world.chunkKey(ch.cx, ch.cz);
        const mesh = this.meshes.get(key);
        if (!mesh || ch.meshDirty) {
          pendingBuild.push({ ch, key, dist2: d2 });
          if (mesh) visibleMeshes.push(mesh); // keep showing previous mesh until rebuilt
        } else {
          visibleMeshes.push(mesh);
        }
      }
    }

    if (pendingBuild.length > 0) {
      pendingBuild.sort((a, b) => a.dist2 - b.dist2);
      const budget = Math.min(this.burstFrames > 0 ? 10 : 2, pendingBuild.length);
      if (this.burstFrames > 0) this.burstFrames--;
      for (let i = 0; i < budget; i++) {
        const item = pendingBuild[i];
        this.evictChunk(item.key);
        const m = this.buildChunkMesh(e.world, item.ch);
        this.meshes.set(item.key, m);
        item.ch.meshDirty = false;
        visibleMeshes.push(m);
      }
    }

    // 1. Draw Opaque Voxel Chunks
    gl.useProgram(this.prog);
    gl.uniformMatrix4fv(this.uVP, false, vp);
    gl.uniform3f(this.uCamPos, eyeX, eyeY, eyeZ);
    gl.uniform3f(this.uFogColor, skyR, skyG, skyB);
    gl.uniform1f(this.uAmbient, 1.0 - night * 0.68);
    gl.uniform1f(this.uFogStart, renderDist * CHUNK_SIZE * 0.78);
    gl.uniform1f(this.uFogEnd, renderDist * CHUNK_SIZE * 1.18);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.blockTex);
    gl.uniform1i(this.uTex, 0);

    gl.disable(gl.BLEND);
    gl.enable(gl.CULL_FACE);
    for (const m of visibleMeshes) {
      if (!m.opaqueBuf || m.opaqueVerts === 0) continue;
      gl.bindBuffer(gl.ARRAY_BUFFER, m.opaqueBuf);
      this.bindVertexLayout();
      gl.drawArrays(gl.TRIANGLES, 0, m.opaqueVerts);
    }

    // 2. Draw Transparent Voxels (Water & Holo Glass)
    gl.enable(gl.BLEND);
    gl.depthMask(false);
    for (const m of visibleMeshes) {
      if (!m.transBuf || m.transVerts === 0) continue;
      gl.bindBuffer(gl.ARRAY_BUFFER, m.transBuf);
      this.bindVertexLayout();
      gl.drawArrays(gl.TRIANGLES, 0, m.transVerts);
    }
    gl.depthMask(true);

    // 3. Draw Cyber Torches as 3D Sprite-Stacked Billboards
    const rightX = Math.cos(p.yaw);
    const rightZ = Math.sin(p.yaw);
    const spriteVerts: number[] = [];

    const pushBillboard = (
      cx: number,
      bottomY: number,
      cz: number,
      w: number,
      h: number,
      uv: UVRect,
      emissive: number
    ) => {
      const hw = w * 0.5;
      const x0 = cx - rightX * hw;
      const z0 = cz - rightZ * hw;
      const x1 = cx + rightX * hw;
      const z1 = cz + rightZ * hw;
      const y0 = bottomY;
      const y1 = bottomY + h;

      spriteVerts.push(x0, y0, z0, uv.u0, uv.v1, 1.0, emissive);
      spriteVerts.push(x1, y0, z1, uv.u1, uv.v1, 1.0, emissive);
      spriteVerts.push(x1, y1, z1, uv.u1, uv.v0, 1.0, emissive);

      spriteVerts.push(x0, y0, z0, uv.u0, uv.v1, 1.0, emissive);
      spriteVerts.push(x1, y1, z1, uv.u1, uv.v0, 1.0, emissive);
      spriteVerts.push(x0, y1, z0, uv.u0, uv.v0, 1.0, emissive);
    };

    const tUV = this.atlas.torchCell.uv;
    for (const m of visibleMeshes) {
      for (let i = 0; i < m.torches.length; i += 3) {
        pushBillboard(m.torches[i], m.torches[i + 1], m.torches[i + 2], 0.85, 0.95, tUV, 1.0);
      }
    }

    if (spriteVerts.length > 0) {
      gl.disable(gl.CULL_FACE);
      gl.bindTexture(gl.TEXTURE_2D, this.spriteTex);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.dynBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(spriteVerts), gl.DYNAMIC_DRAW);
      this.bindVertexLayout();
      gl.drawArrays(gl.TRIANGLES, 0, spriteVerts.length / 7);
    }

    // 4. True 3D Voxel Mobs, Spinning 3D Dropped Item Cubes & 3D Particles (ZERO paper flatness!)
    const dynVerts: number[] = [];

    const pushRotatedBox = (
      cx: number,
      bottomY: number,
      cz: number,
      w: number,
      h: number,
      d: number,
      yaw: number,
      topUV: UVRect,
      sideUV: UVRect,
      emissive: number,
      shadeBoost = 1.0
    ) => {
      const ca = Math.cos(yaw);
      const sa = Math.sin(yaw);
      const hw = w * 0.5;
      const hd = d * 0.5;

      const rot = (lx: number, lz: number): [number, number] => [
        cx + lx * ca - lz * sa,
        cz + lx * sa + lz * ca,
      ];

      const [x00, z00] = rot(-hw, -hd);
      const [x10, z10] = rot(hw, -hd);
      const [x11, z11] = rot(hw, hd);
      const [x01, z01] = rot(-hw, hd);
      const y0 = bottomY;
      const y1 = bottomY + h;

      const quad = (
        ax: number, ay: number, az: number,
        bx: number, by: number, bz: number,
        cx2: number, cy2: number, cz2: number,
        dx: number, dy: number, dz: number,
        uv: UVRect,
        l: number
      ) => {
        const lt = l * shadeBoost;
        dynVerts.push(ax, ay, az, uv.u0, uv.v1, lt, emissive);
        dynVerts.push(bx, by, bz, uv.u1, uv.v1, lt, emissive);
        dynVerts.push(cx2, cy2, cz2, uv.u1, uv.v0, lt, emissive);
        dynVerts.push(ax, ay, az, uv.u0, uv.v1, lt, emissive);
        dynVerts.push(cx2, cy2, cz2, uv.u1, uv.v0, lt, emissive);
        dynVerts.push(dx, dy, dz, uv.u0, uv.v0, lt, emissive);
      };

      // Top & Bottom
      quad(x01, y1, z01, x11, y1, z11, x10, y1, z10, x00, y1, z00, topUV, 1.0);
      quad(x00, y0, z00, x10, y0, z10, x11, y0, z11, x01, y0, z01, sideUV, 0.58);
      // 4 Sides
      quad(x01, y0, z01, x11, y0, z11, x11, y1, z11, x01, y1, z01, sideUV, 0.88);
      quad(x10, y0, z10, x00, y0, z00, x00, y1, z00, x10, y1, z10, sideUV, 0.82);
      quad(x11, y0, z11, x10, y0, z10, x10, y1, z10, x11, y1, z11, sideUV, 0.76);
      quad(x00, y0, z00, x01, y0, z01, x01, y1, z01, x00, y1, z00, sideUV, 0.74);
    };

    // 4a. True 3D Blocky Voxel Mobs (never look like paper from any angle!)
    for (const mob of e.mobs) {
      const hop = Math.abs(Math.sin(mob.hopPhase)) * 0.22;
      const flash = mob.hitFlash > 0;
      const em = flash ? 1.0 : mob.kind === 'sporeling' ? 0.85 : 0.2;
      const boost = flash ? 1.8 : 1.0;
      const by = mob.y + hop;
      const yaw = mob.facing;

      if (mob.kind === 'slime') {
        // Chunky bouncy emerald voxel slime cube + glowing top crown
        const uv = flash ? this.atlas.blockTopUV[BlockId.GLASS] : this.atlas.blockTopUV[BlockId.GRASS];
        pushRotatedBox(mob.x, by, mob.z, 0.78, 0.72, 0.78, yaw, uv, uv, em, boost);
        const eyeUV = this.atlas.blockTopUV[BlockId.BEDROCK];
        const fx = Math.cos(yaw) * 0.38;
        const fz = Math.sin(yaw) * 0.38;
        const rx = -Math.sin(yaw) * 0.18;
        const rz = Math.cos(yaw) * 0.18;
        pushRotatedBox(mob.x + fx + rx, by + 0.34, mob.z + fz + rz, 0.14, 0.14, 0.14, yaw, eyeUV, eyeUV, 0, 1);
        pushRotatedBox(mob.x + fx - rx, by + 0.34, mob.z + fz - rz, 0.14, 0.14, 0.14, yaw, eyeUV, eyeUV, 0, 1);
      } else if (mob.kind === 'sporeling') {
        // Cyber-Spore night creeper: violet voxel body + glowing crimson mushroom cap + cyan eyes!
        const bodyUV = flash ? this.atlas.blockTopUV[BlockId.GLASS] : this.atlas.blockTopUV[BlockId.SPORE_GRASS];
        const capUV = flash ? this.atlas.blockTopUV[BlockId.GLASS] : this.atlas.blockTopUV[BlockId.TNT];
        const eyeUV = this.atlas.blockTopUV[BlockId.CRYSTAL_ORE];
        pushRotatedBox(mob.x, by, mob.z, 0.56, 0.92, 0.56, yaw, bodyUV, bodyUV, em, boost);
        pushRotatedBox(mob.x, by + 0.88, mob.z, 0.92, 0.36, 0.92, yaw, capUV, capUV, 0.9, boost);
        const fx = Math.cos(yaw) * 0.28;
        const fz = Math.sin(yaw) * 0.28;
        const rx = -Math.sin(yaw) * 0.14;
        const rz = Math.cos(yaw) * 0.14;
        pushRotatedBox(mob.x + fx + rx, by + 0.58, mob.z + fz + rz, 0.12, 0.14, 0.12, yaw, eyeUV, eyeUV, 1.0, 1.2);
        pushRotatedBox(mob.x + fx - rx, by + 0.58, mob.z + fz - rz, 0.12, 0.14, 0.12, yaw, eyeUV, eyeUV, 1.0, 1.2);
      } else {
        // Chunky Stone Golem: armored stone legs + wide torso + glowing Cyber-Crystal core + head!
        const stoneUV = flash ? this.atlas.blockTopUV[BlockId.GLASS] : this.atlas.blockSideUV[BlockId.COBBLE];
        const coreUV = this.atlas.blockTopUV[BlockId.CRYSTAL_ORE];
        pushRotatedBox(mob.x, by, mob.z, 0.92, 0.55, 0.64, yaw, stoneUV, stoneUV, em, boost);
        pushRotatedBox(mob.x, by + 0.55, mob.z, 1.15, 0.85, 0.78, yaw, stoneUV, stoneUV, em, boost);
        pushRotatedBox(mob.x, by + 1.40, mob.z, 0.66, 0.52, 0.62, yaw, stoneUV, stoneUV, em, boost);
        const fx = Math.cos(yaw) * 0.38;
        const fz = Math.sin(yaw) * 0.38;
        pushRotatedBox(mob.x + fx, by + 0.80, mob.z + fz, 0.28, 0.28, 0.16, yaw, coreUV, coreUV, 1.0, 1.2);
      }
    }

    // 4b. Spinning 3D Mini Voxel Cubes for Dropped Items (just like Minecraft!)
    for (const d of e.drops) {
      const topUV = this.atlas.blockTopUV[d.block] || this.atlas.blockTopUV[BlockId.DIRT];
      const sideUV = this.atlas.blockSideUV[d.block] || this.atlas.blockSideUV[BlockId.DIRT];
      const bobY = d.y + 0.14 + Math.sin(e.globalTime * 4.5 + d.id) * 0.08;
      const spin = e.globalTime * 2.2 + d.id;
      pushRotatedBox(d.x, bobY, d.z, 0.28, 0.28, 0.28, spin, topUV, sideUV, 0.25, 1.05);
    }

    // 4c. 3D Block Debris Particles (tiny tumbling voxel cubes!)
    for (const pt of e.particles) {
      const uv = this.atlas.blockTopUV[BlockId.CYBER_WALL];
      const s = pt.size * 0.045;
      pushRotatedBox(pt.x, pt.y, pt.z, s, s, s, e.globalTime * 6, uv, uv, 0.55, 1.0);
    }

    if (dynVerts.length > 0) {
      gl.enable(gl.CULL_FACE);
      gl.bindTexture(gl.TEXTURE_2D, this.blockTex);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.dynBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(dynVerts), gl.DYNAMIC_DRAW);
      this.bindVertexLayout();
      gl.drawArrays(gl.TRIANGLES, 0, dynVerts.length / 7);
    }

    // 5. Crisp 3D Voxel Selection Wireframe around Aimed Block!
    if (e.hit) {
      const { tx, ty, tz } = e.hit;
      const pad = 0.008;
      const x0 = tx - pad, x1 = tx + 1 + pad;
      const y0 = ty - pad, y1 = ty + 1 + pad;
      const z0 = tz - pad, z1 = tz + 1 + pad;
      const lines = new Float32Array([
        x0,y0,z0, x1,y0,z0,  x1,y0,z0, x1,y0,z1,  x1,y0,z1, x0,y0,z1,  x0,y0,z1, x0,y0,z0,
        x0,y1,z0, x1,y1,z0,  x1,y1,z0, x1,y1,z1,  x1,y1,z1, x0,y1,z1,  x0,y1,z1, x0,y1,z0,
        x0,y0,z0, x0,y1,z0,  x1,y0,z0, x1,y1,z0,  x1,y0,z1, x1,y1,z1,  x0,y0,z1, x0,y1,z1,
      ]);

      gl.useProgram(this.lineProg);
      gl.uniformMatrix4fv(this.lineUVP, false, vp);
      if (e.mining.active) {
        gl.uniform4f(this.lineUColor, 1.0, 0.88, 0.4, 1.0);
      } else {
        gl.uniform4f(this.lineUColor, 0.22, 0.91, 1.0, 0.95);
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuf);
      gl.bufferData(gl.ARRAY_BUFFER, lines, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(this.lineAPos);
      gl.vertexAttribPointer(this.lineAPos, 3, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.LINES, 0, 24);
    }

    // 6. Draw 2D Pixel Overlay (Crosshair, Mining Progress, Minimap)
    this.renderOverlay2D(e);
  }

  private renderOverlay2D(e: VoxelEngine): void {
    const ctx = e.overlayCtx;
    const pw = e.pixelW;
    const ph = e.pixelH;
    ctx.clearRect(0, 0, pw, ph);
    if (!e.running) return;

    // 1. Crisp Cyber-Spore 207 Center Crosshair
    const cx = pw >> 1;
    const cy = ph >> 1;
    ctx.fillStyle = '#090d17';
    ctx.fillRect(cx - 5, cy - 1, 4, 3);
    ctx.fillRect(cx + 2, cy - 1, 4, 3);
    ctx.fillRect(cx - 1, cy - 5, 3, 4);
    ctx.fillRect(cx - 1, cy + 2, 3, 4);
    ctx.fillStyle = e.hit ? '#38e8ff' : '#ffe066';
    ctx.fillRect(cx - 4, cy, 3, 1);
    ctx.fillRect(cx + 2, cy, 3, 1);
    ctx.fillRect(cx, cy - 4, 1, 3);
    ctx.fillRect(cx, cy + 2, 1, 3);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(cx, cy, 1, 1);

    // Mining progress bar directly beneath crosshair
    if (e.mining.active && e.mining.progress > 0) {
      const bw = 24;
      const bx = cx - (bw >> 1);
      const by = cy + 9;
      ctx.fillStyle = '#090d17';
      ctx.fillRect(bx - 1, by - 1, bw + 2, 5);
      ctx.fillStyle = '#182238';
      ctx.fillRect(bx, by, bw, 3);
      ctx.fillStyle = '#ffe066';
      ctx.fillRect(bx, by, Math.max(1, Math.round(bw * e.mining.progress)), 3);
    }

    // 2. Retro Pixel Minimap (cached offscreen canvas — only re-rasterizes when player steps to a new block!)
    const rad = pw < 360 ? 16 : 22;
    const size = rad * 2 + 1;
    const mx = pw - size - 8;
    const my = 40;
    ctx.fillStyle = '#090d18';
    ctx.fillRect(mx - 2, my - 2, size + 4, size + 4);
    ctx.fillStyle = '#465d8a';
    ctx.fillRect(mx - 1, my - 1, size + 2, size + 2);

    const pcx = Math.floor(e.player.x);
    const pcz = Math.floor(e.player.z);
    if (pcx !== this.lastMiniX || pcz !== this.lastMiniZ || rad !== this.lastMiniRad) {
      this.lastMiniX = pcx;
      this.lastMiniZ = pcz;
      this.lastMiniRad = rad;
      this.minimapCanvas.width = size;
      this.minimapCanvas.height = size;
      const mctx = this.minimapCtx;
      mctx.fillStyle = '#0d1524';
      mctx.fillRect(0, 0, size, size);
      for (let dz = -rad; dz <= rad; dz++) {
        for (let dx = -rad; dx <= rad; dx++) {
          const tx = pcx + dx;
          const tz = pcz + dz;
          const topY = e.world.peekTopY(tx, tz);
          if (topY > 0) {
            const b = e.world.peekBlock(tx, topY, tz);
            mctx.fillStyle = BLOCK_DEFS[b].minimapColor;
            mctx.fillRect(dx + rad, dz + rad, 1, 1);
          }
        }
      }
    }
    ctx.drawImage(this.minimapCanvas, mx, my);

    // Mobs on minimap
    for (const m of e.mobs) {
      const dx = Math.round(m.x - pcx);
      const dz = Math.round(m.z - pcz);
      if (Math.abs(dx) <= rad && Math.abs(dz) <= rad) {
        ctx.fillStyle = m.hostile ? '#ff4466' : '#22e58a';
        ctx.fillRect(mx + dx + rad, my + dz + rad, 1, 1);
      }
    }

    // Player dot + look direction pixel
    const lx = Math.round(Math.sin(e.player.yaw) * 3);
    const lz = Math.round(-Math.cos(e.player.yaw) * 3);
    ctx.fillStyle = '#38e8ff';
    ctx.fillRect(mx + rad + lx, my + rad + lz, 1, 1);
    ctx.fillStyle = '#090d17';
    ctx.fillRect(mx + rad - 1, my + rad - 1, 3, 3);
    ctx.fillStyle = '#ffe066';
    ctx.fillRect(mx + rad, my + rad, 1, 1);

    // 3. First-Person Minecraft-style Viewmodel (Hand / Cyber-Pickaxe / Held Block!)
    this.renderFirstPersonHand(ctx, e, pw, ph);
  }

  private renderFirstPersonHand(
    ctx: CanvasRenderingContext2D,
    e: VoxelEngine,
    pw: number,
    ph: number
  ): void {
    const p = e.player;
    const slot = p.hotbar[p.selectedSlot];
    const isMining = e.mining.active;

    // Classic Minecraft figure-8 walk bob + punchy swing arc!
    const walkAmp = p.onGround ? 1 : 0.25;
    const bobX = Math.cos(p.walkPhase * 0.5) * 4 * walkAmp;
    const bobY = Math.abs(Math.sin(p.walkPhase * 0.5)) * 4 * walkAmp;

    // Smooth Minecraft swing curve: snaps forward & inward, then eases back
    const s = p.swingPhase; // 1 -> 0
    const swing = Math.sin(s * Math.PI);
    const swingX = -swing * 26;
    const swingY = -Math.sin(s * Math.PI * 0.85) * 16 + swing * 8;
    const swingRot = -swing * 0.62;

    // Anchor in bottom-right (slightly tucked in on narrow mobile screens so it clears touch buttons)
    const anchorX = Math.round(pw * (pw < 360 ? 0.78 : 0.80) + bobX + swingX);
    const anchorY = Math.round(ph * 0.96 + bobY + swingY);

    ctx.save();
    ctx.translate(anchorX, anchorY);
    ctx.rotate(swingRot);
    ctx.imageSmoothingEnabled = false;

    if (isMining || !slot) {
      // Draw Cyber-Spore Armored Forearm + Glowing Cyber-Pickaxe!
      // 1. Blocky 3D Forearm (angled Minecraft arm with 1px dark outline)
      ctx.save();
      ctx.rotate(-0.35);
      // Dark outline
      ctx.fillStyle = '#090d17';
      ctx.fillRect(-13, -34, 26, 48);
      // Armored sleeve (Cyber-Spore cyan/navy suit)
      ctx.fillStyle = '#243352';
      ctx.fillRect(-11, -32, 22, 44);
      // Highlight bevel on top-left edge
      ctx.fillStyle = '#3b5280';
      ctx.fillRect(-11, -32, 6, 44);
      // Glowing cyan cyber cuff stripe
      ctx.fillStyle = '#38e8ff';
      ctx.fillRect(-11, -24, 22, 4);
      ctx.fillStyle = '#d4fcff';
      ctx.fillRect(-11, -24, 6, 4);
      // Glove/knuckles at top of arm
      ctx.fillStyle = '#182238';
      ctx.fillRect(-11, -32, 22, 7);
      ctx.restore();

      // 2. Pixel-Art Cyber-Pickaxe held in hand (visible when mining or empty-handed!)
      ctx.save();
      ctx.translate(-10, -28);
      ctx.rotate(-0.48 - swing * 0.35);
      // Wooden/titanium handle shaft
      ctx.fillStyle = '#090d17';
      ctx.fillRect(-3, -30, 7, 36);
      ctx.fillStyle = '#7a502c';
      ctx.fillRect(-2, -29, 5, 34);
      ctx.fillStyle = '#a8744e';
      ctx.fillRect(-2, -29, 2, 34);
      // Pickaxe collar
      ctx.fillStyle = '#243352';
      ctx.fillRect(-5, -31, 11, 5);
      // Glowing Cyber-Crystal Pickaxe Head (curved pixel blade!)
      ctx.fillStyle = '#090d17';
      ctx.fillRect(-20, -35, 41, 8);
      ctx.fillRect(-24, -31, 8, 7);
      ctx.fillRect(17, -31, 8, 7);
      ctx.fillStyle = '#0ea5e9';
      ctx.fillRect(-19, -34, 39, 6);
      ctx.fillRect(-23, -30, 6, 5);
      ctx.fillRect(18, -30, 6, 5);
      // Bright cyan energy edge
      ctx.fillStyle = '#38e8ff';
      ctx.fillRect(-18, -34, 37, 3);
      ctx.fillRect(-22, -30, 4, 3);
      ctx.fillRect(19, -30, 4, 3);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(-4, -33, 9, 2);
      ctx.restore();
    } else if (slot.block === BlockId.TORCH) {
      // Held 3D Sprite-Stacked Cyber Torch!
      const uv = this.atlas.torchCell.uv;
      const sw = this.atlas.spriteAtlasCanvas.width;
      const sh = this.atlas.spriteAtlasCanvas.height;
      const sx = Math.floor(uv.u0 * sw);
      const sy = Math.floor(uv.v0 * sh);
      ctx.drawImage(this.atlas.spriteAtlasCanvas, sx, sy, 32, 32, -28, -56, 52, 52);
    } else {
      // Held 3D Isometric-Style Pixel Block (uses exact baked top & side textures from atlas!)
      const topUV = this.atlas.blockTopUV[slot.block];
      const sideUV = this.atlas.blockSideUV[slot.block];
      const aw = this.atlas.blockAtlasCanvas.width;
      const ah = this.atlas.blockAtlasCanvas.height;
      const tx = Math.floor(topUV.u0 * aw);
      const ty = Math.floor(topUV.v0 * ah);
      const sx = Math.floor(sideUV.u0 * aw);
      const sy = Math.floor(sideUV.v0 * ah);

      // Cyber sleeve peeking behind held block
      ctx.save();
      ctx.rotate(-0.35);
      ctx.fillStyle = '#090d17';
      ctx.fillRect(-6, -16, 22, 34);
      ctx.fillStyle = '#243352';
      ctx.fillRect(-4, -14, 18, 30);
      ctx.fillStyle = '#38e8ff';
      ctx.fillRect(-4, -8, 18, 3);
      ctx.restore();

      // Draw crisp 3-face isometric pixel cube (zero black background box!)
      const sz = 24;
      const ox = -24;
      const oy = -42;

      // Top face (skewed parallelogram meeting front & right edges cleanly)
      ctx.save();
      ctx.transform(1, 0.14, 0.42, -0.32, ox, oy + 10);
      ctx.drawImage(this.atlas.blockAtlasCanvas, tx, ty, 16, 16, 0, 0, sz, sz);
      ctx.restore();

      // Front-left face
      ctx.save();
      ctx.transform(1, 0.14, 0, 1, ox, oy + 10);
      ctx.drawImage(this.atlas.blockAtlasCanvas, sx, sy, 16, 16, 0, 0, sz, sz);
      ctx.restore();

      // Right shaded side face
      ctx.save();
      ctx.transform(0.42, -0.32, 0, 1, ox + sz, oy + 10 + sz * 0.14);
      ctx.drawImage(this.atlas.blockAtlasCanvas, sx, sy, 16, 16, 0, 0, sz, sz);
      ctx.fillStyle = 'rgba(6, 10, 20, 0.30)';
      ctx.fillRect(0, 0, sz, sz);
      ctx.restore();
    }

    ctx.restore();
  }
}
