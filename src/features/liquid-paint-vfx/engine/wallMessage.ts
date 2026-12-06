import * as THREE from 'three';
import { wrapWallMessage } from '../../../content/wallMessage';
import type { VfxSettings } from '../types';

/** A single transparent, wall-lit decal. Redrawn on edits only, never every frame. */
export class WallMessage {
  private canvas = document.createElement('canvas');
  private texture = new THREE.CanvasTexture(this.canvas);
  private material = new THREE.MeshStandardMaterial({
    map: this.texture, transparent: true, depthWrite: false, roughness: 1,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  });
  readonly mesh = new THREE.Mesh(new THREE.PlaneGeometry(2.55, 2.65), this.material);
  private settings: VfxSettings;
  private disposed = false;

  constructor(settings: VfxSettings) {
    this.canvas.width = 1024;
    this.canvas.height = 1064;
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.mesh.name = 'handwritten-wall-message';
    this.mesh.receiveShadow = true;
    this.settings = { ...settings };
    this.update(settings);
    // The font is bundled locally; the callback must not revive disposed GPU resources.
    void document.fonts.load('500 100px "Wall Handwriting"').then(() => {
      if (!this.disposed) this.update(this.settings);
    }).catch(() => { /* Keep the readable cursive fallback if font loading is unavailable. */ });
  }

  update(settings: VfxSettings) {
    if (this.disposed) return;
    this.settings = { ...settings };
    this.mesh.visible = Boolean(settings.wallMessage.trim());
    this.mesh.position.set(settings.messageSide === 'left' ? -2.98 : 2.98, 0.4, -0.132);
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    const inks = { auto: ['dark-museum', 'brick', 'wood'].includes(settings.wallStyle) ? '#f4eadb' : '#303039', red: '#b73e47', blue: '#486bc4' };
    ctx.fillStyle = inks[settings.messageInk];
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const scale = Number.isFinite(settings.messageSize) ? THREE.MathUtils.clamp(settings.messageSize, 0.65, 1.4) : 1;
    let size = 112 * scale;
    let lines: string[];
    do {
      ctx.font = `500 ${size}px "Wall Handwriting", cursive`;
      lines = wrapWallMessage(settings.wallMessage, (text) => ctx.measureText(text).width, 870);
      if (lines.length * size * 1.22 <= 900 || size <= 2) break;
      size -= 2;
    } while (true);
    const gap = size * 1.22;
    lines.forEach((line, i) => {
      ctx.save();
      ctx.translate(512, 532 + (i - (lines.length - 1) / 2) * gap);
      ctx.rotate(Math.sin(i * 2.7 + 0.3) * 0.013);
      ctx.fillText(line, 0, 0);
      ctx.restore();
    });
    this.texture.needsUpdate = true;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.texture.dispose();
  }
}
