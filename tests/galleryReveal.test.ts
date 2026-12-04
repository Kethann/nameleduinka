import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createLayerShaderMaterial, LAYER_PAD } from '../src/features/liquid-paint-vfx/engine/shaders';

describe('gallery layer shader', () => {
  const shaderFor = (lowTier: boolean) => {
    const texture = new THREE.Texture();
    const material = createLayerShaderMaterial(texture, lowTier);
    return { material, texture, shader: material.fragmentShader };
  };

  it('reveals continuously, never in quantized rectangular cells', () => {
    const { material, texture, shader } = shaderFor(false);
    // floor inside the interpolated noise implementation is valid; quantizing UVs is not.
    expect(shader).not.toMatch(/floor\(vUv/);
    expect(shader).not.toContain('sectionCell');
    expect(shader).toContain('sweep * (sweep * 6.0 - 15.0) + 10.0'); // quintic feather
    expect(material.transparent).toBe(true);
    expect(material.depthWrite).toBe(false);
    material.dispose(); texture.dispose();
  });

  it('keeps the media sharp and puts smoke only at the edges, coloured by the media there', () => {
    const { material, texture, shader } = shaderFor(false);
    // A soft smoky edge of at most 11% of the layer (no hard cut line), not the old oval cut.
    expect(shader).toContain('mix(0.035, 0.11, uSmokeBlend)');
    // The haze fades out before the padded quad ends on every side, so no straight border line shows.
    expect(shader).toMatch(/smoothstep\(0\.45, 0\.92, toBorder\.x\)\) \* \(1\.0 - smoothstep\(0\.45, 0\.92, toBorder\.y\)\)/);
    expect(shader).not.toContain('length(p * vec2(1.04, 1.08))');
    // Edge smoke samples the media at the nearest edge point.
    expect(shader).toMatch(/edgeCol = \(media\(near\)/);
    // The quad is padded so smoke can drift past the border.
    expect(material.uniforms.uPad!.value).toBe(LAYER_PAD);
    expect(LAYER_PAD).toBeGreaterThan(0.1);
    material.dispose(); texture.dispose();
  });

  it('decodes video textures in the shader', () => {
    const { material, texture, shader } = shaderFor(false);
    expect(shader).toContain('if (uIsVideo > 0.5) t.rgb = toLinear(t.rgb);');
    material.dispose(); texture.dispose();
  });

  it('uses a cheaper path on low-tier phones', () => {
    const low = shaderFor(true);
    const high = shaderFor(false);
    expect(low.material.defines).toMatchObject({ LOW_TIER: 1 });
    expect(high.material.defines).not.toHaveProperty('LOW_TIER');
    for (const s of [low, high]) { s.material.dispose(); s.texture.dispose(); }
  });
});
