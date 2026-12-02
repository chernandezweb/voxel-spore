// VOXEL-SPORE // Procedural Web Audio Retro Sound Engine (Zero asset downloads)

class SoundEngine {
  private ctx: AudioContext | null = null;
  enabled = true;
  private lastTick = 0;

  private ensure(): AudioContext | null {
    if (!this.enabled) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private tone(
    freq: number,
    endFreq: number,
    dur: number,
    type: OscillatorType = 'square',
    vol = 0.08
  ): void {
    const ctx = this.ensure();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + dur);
    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + dur);
  }

  playMineTick(mat: 'dirt' | 'stone' | 'wood' | 'crystal' | 'sand'): void {
    const now = performance.now();
    if (now - this.lastTick < 110) return;
    this.lastTick = now;
    if (mat === 'stone') this.tone(360 + Math.random() * 80, 140, 0.055, 'triangle', 0.07);
    else if (mat === 'wood') this.tone(240 + Math.random() * 40, 120, 0.06, 'square', 0.05);
    else if (mat === 'crystal') this.tone(880 + Math.random() * 180, 1320, 0.07, 'sine', 0.06);
    else this.tone(170 + Math.random() * 40, 75, 0.05, 'triangle', 0.07);
  }

  playBreak(mat: 'dirt' | 'stone' | 'wood' | 'crystal' | 'sand'): void {
    if (mat === 'crystal') {
      this.tone(740, 1480, 0.12, 'triangle', 0.09);
      setTimeout(() => this.tone(1100, 1760, 0.10, 'sine', 0.06), 35);
    } else if (mat === 'stone') {
      this.tone(220, 65, 0.11, 'sawtooth', 0.08);
    } else if (mat === 'wood') {
      this.tone(300, 110, 0.09, 'square', 0.07);
    } else {
      this.tone(180, 58, 0.09, 'triangle', 0.08);
    }
  }

  playPlace(): void {
    this.tone(200, 320, 0.07, 'triangle', 0.08);
  }

  playPickup(): void {
    this.tone(520, 980, 0.075, 'sine', 0.07);
  }

  playJump(): void {
    this.tone(210, 420, 0.09, 'square', 0.045);
  }

  playCraft(): void {
    this.tone(440, 660, 0.08, 'triangle', 0.08);
    setTimeout(() => this.tone(660, 880, 0.11, 'triangle', 0.08), 65);
  }

  playHit(): void {
    this.tone(160, 55, 0.1, 'sawtooth', 0.09);
  }

  playExplosion(): void {
    this.tone(120, 28, 0.35, 'sawtooth', 0.16);
    this.tone(85, 22, 0.4, 'square', 0.10);
  }
}

export const soundEngine = new SoundEngine();
