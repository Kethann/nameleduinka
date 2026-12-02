import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createDepthMediaShaderMaterial } from '../src/features/liquid-paint-vfx/engine/shaders';

describe('gallery brush reveal regression', () => {
  it('uses a continuous directional reveal instead of quantized rectangular cells', () => {
    const texture = new THREE.Texture();
    const material = createDepthMediaShaderMaterial(texture, new THREE.Color('#ac5634'));
    const shader = material.fragmentShader;
    // floor inside the interpolated noise implementation is valid; quantizing UVs is not.
    expect(shader).not.toMatch(/floor\(vUv/);
    expect(shader).not.toContain('sectionCell');
    expect(shader).toContain('sweep * 0.88 + bristle * 0.12');
    expect(shader).toContain('smoothstep(0.72, 0.98, length(p))');
    expect(shader).toContain('smoothstep(0.0, 0.48, uProgress)');
    expect(shader).toContain('feather * 6.0 - 15.0');
    expect(shader).toContain('mask + smokeAura * 0.48 * (1.0 - mask)');
    expect(shader).toContain('smoke) * revealT * entryFade');
    expect(material.transparent).toBe(true);
    expect(material.depthWrite).toBe(false);
    material.dispose();
    texture.dispose();
  });
});
