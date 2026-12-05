import * as THREE from 'three';

const NOISE_GLSL = /* glsl */ `
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm4(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    v += a * vnoise(p);
    p = rot * p * 2.03 + vec2(17.1, 31.7);
    a *= 0.5;
  }
  return v;
}
`;

export function createCanvasShaderMaterial(
  linenTex: THREE.Texture,
  artTex: THREE.Texture,
  layerTex: THREE.Texture,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    uniforms: {
      uHide: { value: 0 }, // 0 picture shown, 1 hidden while the layers play
      uHiddenAlpha: { value: 1 }, // Hand view: dark empty canvas. Camera view: see the real object through it.
      uArtRect: { value: new THREE.Vector4(0, 0, 1, 1) }, // where the picture sits on the canvas (UV); outside it are empty bars
      uAbsorbTint: { value: new THREE.Color(1, 1, 1) },
      uLinen: { value: linenTex },
      uArt: { value: artTex },
      uTargetVideo: { value: artTex },
      uHasTargetVideo: { value: 0 },
      uTargetVideoAspect: { value: 1 },
      uLayerMap: { value: layerTex },
      uLayerPresence: { value: new THREE.Vector4(1, 1, 1, 1) },
      uExtractAmount: { value: 0.65 },
      uDrySheen: { value: 0.0 },
      uInspectLayers: { value: 0.0 },
      uRoomDim: { value: 1.0 },
      uTime: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uLinen;
      uniform sampler2D uArt;
      uniform sampler2D uTargetVideo;
      uniform float uHasTargetVideo;
      uniform float uTargetVideoAspect;
      uniform sampler2D uLayerMap;
      uniform vec4 uLayerPresence;
      uniform float uExtractAmount;
      uniform float uDrySheen;
      uniform float uInspectLayers;
      uniform float uRoomDim;
      uniform float uTime;
      uniform float uHide;
      uniform float uHiddenAlpha;
      uniform vec4 uArtRect;
      uniform vec3 uAbsorbTint;
      varying vec2 vUv;

      ${NOISE_GLSL}

      void main() {
        vec3 linen = texture2D(uLinen, vUv * 3.0).rgb;
        vec3 art = texture2D(uArt, vUv).rgb;
        vec4 lm = texture2D(uLayerMap, vUv);

        // Normalize layer weights
        float sumW = lm.r + lm.g + lm.b + lm.a;
        vec4 w = sumW > 0.001 ? lm / sumW : vec4(0.0, 1.0, 0.0, 0.0);

        float presence = dot(w, uLayerPresence);

        // Critical zero-disappearance guarantee: when all layers are at 1.0, mask is strictly 1.0
        float allPresent = step(3.999, uLayerPresence.x + uLayerPresence.y + uLayerPresence.z + uLayerPresence.w);
        float organicEdge = fbm4(vUv * 8.5 + vec2(0.0, uTime * 0.08));
        float softMask = smoothstep(0.08, 0.92, clamp(presence + (organicEdge - 0.5) * 0.26 * (1.0 - allPresent), 0.0, 1.0));
        float effectiveMask = mix(1.0 - uExtractAmount * (1.0 - softMask), 1.0, allPresent);
        effectiveMask = mix(effectiveMask, 1.0, allPresent);
        effectiveMask = mix(effectiveMask, softMask, uHasTargetVideo);

        // Wet-to-satin drying sheen during 0.90 -> 0.98
        float sheenBand = smoothstep(0.15, 0.85, sin(vUv.x * 4.2 + vUv.y * 2.4 - uTime * 1.4) * 0.5 + 0.5);
        vec3 artWithSheen = art + vec3(0.09, 0.085, 0.075) * uDrySheen * sheenBand * effectiveMask;

        vec2 videoUv = (vUv - 0.5) * vec2(max(1.0, 0.8 / uTargetVideoAspect), max(1.0, uTargetVideoAspect / 0.8)) + 0.5;
        float insideVideo = step(0.0, videoUv.x) * step(videoUv.x, 1.0) * step(0.0, videoUv.y) * step(videoUv.y, 1.0);
        vec3 encodedVideo = texture2D(uTargetVideo, clamp(videoUv, 0.0, 1.0)).rgb * insideVideo;
        vec3 linearVideo = mix(encodedVideo / 12.92, pow((encodedVideo + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), encodedVideo));
        vec3 col = mix(mix(linen, linearVideo, uHasTargetVideo), artWithSheen, effectiveMask);

        // Optional 4-layer semantic inspection overlay
        if (uInspectLayers > 0.5) {
          vec3 inspectCol =
            w.r * vec3(0.18, 0.68, 0.72) + // Layer 0: Background Wash (teal)
            w.g * vec3(0.92, 0.62, 0.34) + // Layer 1: Base Form / Skin (amber)
            w.b * vec3(0.55, 0.24, 0.78) + // Layer 2: Hair & Shadows (violet)
            w.a * vec3(0.98, 0.28, 0.45);  // Layer 3: Eyes & Fine Details (rose)
          col = mix(col, inspectCol, 0.62);
        }

        // Subtle gallery vignette & cinema dimming
        vec2 centered = vUv - 0.5;
        float vig = 1.0 - dot(centered, centered) * 0.14;
        col *= vig * mix(mix(0.26, 1.0, uRoomDim), 1.0, uHasTargetVideo * (1.0 - effectiveMask));

        // Hidden while the layers play; then it soaks back in from the centre like ink into paper,
        // with a wet front in the colour of the layers it absorbed.
        float shown = 1.0;
        if (uHide > 0.001) {
          float d = clamp(length((vUv - 0.5) * vec2(0.85, 1.0)) * 1.35 + (fbm4(vUv * 5.0 + uTime * 0.05) - 0.5) * 0.4, 0.0, 1.0);
          shown = smoothstep(d, d + 0.22, (1.0 - uHide) * 1.25);
          float front = shown * (1.0 - shown) * 4.0;
          col = mix(col, uAbsorbTint * (0.6 + 0.6 * fbm4(vUv * 9.0 - uTime * 0.1)), front * 0.55);
          col = mix(linen * 0.06, col, shown);
        }
        // Camera view: the empty bars beside a contain-fit picture are see-through, never a dark border over the real world.
        float inArt = step(uArtRect.x, vUv.x) * step(vUv.x, uArtRect.z) * step(uArtRect.y, vUv.y) * step(vUv.y, uArtRect.w);
        float bars = (1.0 - inArt) * (1.0 - uHiddenAlpha);
        // While hidden, the empty place is only a soft dark patch with feathered sides: no rectangle shows
        // behind the flying layers.
        vec2 ce = min(vUv, 1.0 - vUv);
        float patchSoft = smoothstep(0.0, 0.3, ce.x) * smoothstep(0.0, 0.24, ce.y);
        patchSoft = patchSoft * patchSoft * (3.0 - 2.0 * patchSoft);
        gl_FragColor = vec4(col, mix(uHiddenAlpha * patchSoft * 0.8, 1.0, shown) * (1.0 - bars));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

export function createSmokeShaderMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    uniforms: {
      uTime: { value: 0.0 },
      uSmokeDensity: { value: 1.0 },
      uSmokeSize: { value: 1.35 },
      uSmokeSpread: { value: 1.0 },
      uSweepBack: { value: 0.0 }, // 0 = front camera smoke, 1 = swept back into frame
      uExtractAmount: { value: 0.65 },
      uLayerSpread: { value: new THREE.Vector4(0, 0, 0, 0) }, // how much of each layer is currently in the room
      uRichness: { value: 1.1 },
      uMediaTint: { value: new THREE.Color(1, 1, 1) }, // colour of the layer currently flying past
      uMediaTintAmount: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aColorA;
      attribute vec3 aColorB;
      attribute float aLayerIdx;
      attribute float aSeed;
      attribute float aScale;
      attribute vec3 aRoomOffset;

      uniform float uTime;
      uniform float uSmokeSize;
      uniform float uSmokeSpread;
      uniform float uSweepBack;
      uniform vec4 uLayerSpread;
      uniform float uExtractAmount;

      varying vec2 vUv;
      varying vec3 vColorA;
      varying vec3 vColorB;
      varying float vAlpha;
      varying float vSeed;

      void main() {
        vUv = uv;
        vColorA = aColorA;
        vColorB = aColorB;
        vSeed = aSeed;

        int li = int(clamp(floor(aLayerIdx + 0.5), 0.0, 3.0));
        float spread = li == 0 ? uLayerSpread.x : (li == 1 ? uLayerSpread.y : (li == 2 ? uLayerSpread.z : uLayerSpread.w));
        spread *= mix(0.45, 1.15, uExtractAmount);

        vAlpha = smoothstep(0.02, 0.35, spread);

        // Instance base position (canvas/wall) -> starts at front camera smoke and sweeps backward
        vec4 worldBase = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        vec3 spreadOffset = aRoomOffset * vec3(uSmokeSpread, mix(1.0, uSmokeSpread, 0.75), mix(1.0, uSmokeSpread, 0.45));
        vec3 frontCenter = worldBase.xyz + spreadOffset * (1.0 - uSweepBack * 0.88);
        vec3 center = mix(worldBase.xyz, frontCenter, spread);

        // Subtle live swirl drift + buoyant curl motion like real smoke
        float speed = 0.24 + fract(aSeed * 3.1) * 0.34;
        float ang = uTime * speed + aSeed * 6.2831;
        float ang2 = uTime * (speed * 0.63) - aSeed * 4.17;
        float frontFactor = smoothstep(0.3, 2.8, aRoomOffset.z);

        center.x += (cos(ang) * 0.18 + sin(ang2) * 0.14) * spread * (0.6 + frontFactor * 1.4);
        center.y += (sin(ang * 0.85) * 0.14 + fract(aSeed * 9.7) * 0.12 * sin(uTime * 0.35 + aSeed * 5.0)) * spread;
        center.z += cos(ang2 * 0.7) * 0.16 * spread;

        // Camera-facing billboard
        vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);

        float rot = aSeed * 6.2831 + uTime * (0.22 * (fract(aSeed * 7.3) - 0.5));
        float c = cos(rot);
        float s = sin(rot);
        vec2 rp = vec2(position.x * c - position.y * s, position.x * s + position.y * c);

        // Front smoke is much larger and swells organically; back smoke stays normal
        float breath = 1.0 + 0.16 * sin(uTime * 0.7 + aSeed * 12.0);
        float depthScale = mix(1.15, 2.85, frontFactor);
        float size = aScale * depthScale * breath * uSmokeSize * mix(0.30, 1.0, spread);
        vec3 finalPos = center + (camRight * rp.x + camUp * rp.y) * size;
        // Never fog the lens: smoke right at the camera fades out (the real phone can be close to the picture).
        vAlpha *= smoothstep(0.35 + size * 0.5, 1.4 + size, distance(center, cameraPosition));

        gl_Position = projectionMatrix * viewMatrix * vec4(finalPos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uSmokeDensity;
      uniform vec3 uMediaTint;
      uniform float uMediaTintAmount;
      varying vec2 vUv;
      varying vec3 vColorA;
      varying vec3 vColorB;
      varying float vAlpha;
      varying float vSeed;

      ${NOISE_GLSL}

      void main() {
        if (vAlpha < 0.01) discard;
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        if (r > 1.0) discard;

        // 4-octave domain-warped FBM curl smoke (moving continuously like real smoke)
        vec2 drift = vec2(sin(uTime * 0.22 + vSeed * 6.0) * 0.25, uTime * 0.16);
        vec2 q = vec2(
          fbm4(p * 1.8 + drift + vec2(vSeed * 11.3, uTime * 0.19)),
          fbm4(p * 1.8 - drift * 0.7 + vec2(vSeed * 5.7 + 4.2, -uTime * 0.16))
        );
        float f = fbm4(p * 2.2 + q * 1.65 + vec2(uTime * 0.13, -uTime * 0.10));

        float radialMask = smoothstep(1.0, 0.18, r);
        float density = smoothstep(0.22, 0.82, f * radialMask * 1.35);

        // Dual marbled pigment colors + subtle energy-wisp rim glow
        float marble = smoothstep(0.25, 0.78, q.x * 0.6 + f * 0.5);
        vec3 col = mix(vColorA, vColorB, marble);
        float wisp = smoothstep(0.55, 0.92, f) * (1.0 - radialMask * 0.45);
        col += mix(vColorA, vec3(1.0, 0.92, 0.82), 0.35) * wisp * 0.28;
        // Take the colour of the picture or video in front: darker in the thick parts, lighter in the wisps.
        vec3 tint = uMediaTint * mix(0.7, 1.25, f) + uMediaTint * wisp * 0.35;
        col = mix(col, tint, uMediaTintAmount);

        // Kept light so the media, not the smoke, is the subject.
        float alpha = density * vAlpha * 0.2 * uSmokeDensity;
        if (alpha < 0.005) discard;

        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.5));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

export function createSplashShaderMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0.0 },
      uWallStick: { value: new THREE.Vector4(0, 0, 0, 0) }, // per-layer stick 0..1
      uDripAmount: { value: 0.0 }, // 0..1 during Phase 2, retracts in Phase 3
      uSplashSize: { value: 1.0 },
      uGloss: { value: 1.0 }, // 1.0 Wet Acrylic, 0.65 Oil Impasto, 0.14 Gouache
      uRoomDim: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aColorA;
      attribute vec3 aColorB;
      attribute float aLayerIdx;
      attribute float aFormId;
      attribute float aSeed;
      attribute float aDripCount;

      uniform float uSplashSize;
      uniform vec4 uWallStick;

      varying vec2 vUv;
      varying vec3 vColorA;
      varying vec3 vColorB;
      varying float vFormId;
      varying float vSeed;
      varying float vDripCount;
      varying float vStick;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        vUv = uv;
        vColorA = aColorA;
        vColorB = aColorB;
        vFormId = aFormId;
        vSeed = aSeed;
        vDripCount = aDripCount;

        int li = int(clamp(floor(aLayerIdx + 0.5), 0.0, 3.0));
        vStick = li == 0 ? uWallStick.x : (li == 1 ? uWallStick.y : (li == 2 ? uWallStick.z : uWallStick.w));

        vec3 scaled = position * mix(0.25, 1.0, smoothstep(0.0, 0.45, vStick)) * uSplashSize;
        vec4 wp = modelMatrix * instanceMatrix * vec4(scaled, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);

        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uDripAmount;
      uniform float uGloss;
      uniform float uRoomDim;

      varying vec2 vUv;
      varying vec3 vColorA;
      varying vec3 vColorB;
      varying float vFormId;
      varying float vSeed;
      varying float vDripCount;
      varying float vStick;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      ${NOISE_GLSL}

      // 5 distinct procedural GLSL splash morphologies
      float evalSplashForm(vec2 p, int form, float seed) {
        float ang = atan(p.y, p.x);
        float rad = length(p);

        if (form == 0) {
          // 0. Starburst Impact Crown (6-11 arms + satellite droplets)
          float arms = 6.0 + floor(fract(seed * 13.7) * 6.0);
          float star = 0.42 + 0.28 * pow(abs(cos(ang * arms * 0.5 + seed * 6.28)), 1.6);
          float core = smoothstep(star, star - 0.08, rad);
          float sat = 0.0;
          for (int i = 0; i < 4; i++) {
            float fi = float(i);
            float sa = seed * 6.28 + fi * 1.57 + 0.4;
            vec2 sp = vec2(cos(sa), sin(sa)) * (0.64 + 0.14 * fract(seed * (fi + 2.1)));
            sat = max(sat, smoothstep(0.11, 0.05, length(p - sp)));
          }
          return clamp(max(core, sat), 0.0, 1.0);
        } else if (form == 1) {
          // 1. Sweeping Crescent Whip / Flung Arc
          vec2 c1 = p - vec2(0.08, 0.05);
          vec2 c2 = p - vec2(0.24, 0.18);
          float outer = smoothstep(0.76, 0.64, length(c1 * vec2(1.0, 1.35)));
          float inner = smoothstep(0.50, 0.40, length(c2 * vec2(1.1, 1.25)));
          float whip = clamp(outer - inner * 0.92, 0.0, 1.0);
          float n = fbm4(p * 4.5 + seed * 9.1);
          return smoothstep(0.28, 0.56, whip + (n - 0.5) * 0.22);
        } else if (form == 2) {
          // 2. Directional Velocity Streak / Brush-Splat
          float ca = cos(seed * 3.14);
          float sa = sin(seed * 3.14);
          vec2 rp = vec2(p.x * ca - p.y * sa, p.x * sa + p.y * ca);
          float streak = length(vec2(rp.x * 0.55, rp.y * 2.1));
          float n = vnoise(vec2(rp.x * 5.0, rp.y * 14.0) + seed * 7.0);
          return smoothstep(0.68, 0.42, streak + (n - 0.5) * 0.24);
        } else if (form == 3) {
          // 3. Organic Torn Liquid Sheet (with internal negative-space holes)
          float n = fbm4(p * 3.2 + seed * 12.3);
          float blob = smoothstep(0.74, 0.44, rad + (n - 0.5) * 0.36);
          float holes = smoothstep(0.32, 0.44, fbm4(p * 6.8 - seed * 4.5));
          return blob * holes;
        } else {
          // 4. Splatter Scatter Cluster (9 asymmetric droplets)
          float d = 0.0;
          for (int i = 0; i < 9; i++) {
            float fi = float(i);
            float a = fract(seed * 7.13 + fi * 0.618) * 6.2831;
            float dist = (fi == 0.0 ? 0.0 : 0.18 + 0.52 * fract(seed * 3.7 + fi * 0.37));
            float rSize = fi == 0.0 ? 0.28 : (0.08 + 0.11 * fract(seed * 11.1 + fi * 0.29));
            vec2 dp = vec2(cos(a), sin(a)) * dist;
            d = max(d, smoothstep(rSize, rSize * 0.55, length(p - dp)));
          }
          return d;
        }
      }

      void main() {
        if (vStick < 0.02) discard;

        // Shift UV space slightly upward so drips have room below on wall splashes
        vec2 p = vUv * 2.0 - 1.0;
        int form = int(clamp(floor(vFormId + 0.5), 0.0, 4.0));
        float mask = evalSplashForm(p * 1.15, form, vSeed);

        // Tiered animated gravity drips on wall splashes (4 on large, 2 on medium, 1 on small, 0 on floor)
        if (vDripCount > 0.5 && uDripAmount > 0.01) {
          int dc = int(vDripCount + 0.5);
          for (int i = 0; i < 4; i++) {
            if (i >= dc) break;
            float fi = float(i);
            float dx = mix(-0.42, 0.42, fract(vSeed * 4.7 + fi * 0.31));
            float dripLen = (0.38 + 0.44 * fract(vSeed * 9.3 + fi * 0.47)) * uDripAmount;
            float w = 0.042 - 0.012 * (fi / 4.0);
            if (p.y < 0.05 && p.y > -0.05 - dripLen) {
              float distX = abs(p.x - dx);
              float tip = smoothstep(-0.05 - dripLen, -0.05 - dripLen + 0.12, p.y);
              float dripMask = smoothstep(w, w * 0.35, distX) * tip;
              mask = max(mask, dripMask);
            }
          }
        }

        if (mask < 0.08) discard;

        // Marbled pigment color
        float m = fbm4(p * 3.6 + vSeed * 5.1);
        vec3 baseCol = mix(vColorA, vColorB, smoothstep(0.28, 0.72, m));

        // Dielectric lighting & specular highlight based on Paint Finish
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L1 = normalize(vec3(2.35, 3.35, 3.85) - vWorldPos);
        vec3 N = normalize(vWorldNormal + vec3((m - 0.5) * 0.25, (m - 0.5) * 0.25, 0.0));
        float ndotl = max(dot(N, L1), 0.15);
        vec3 H = normalize(L1 + V);
        float shininess = mix(10.0, 96.0, uGloss);
        float spec = pow(max(dot(N, H), 0.0), shininess) * mix(0.06, 0.55, uGloss);

        vec3 lit = baseCol * (0.42 + 0.65 * ndotl) + vec3(1.0, 0.96, 0.90) * spec;
        lit *= mix(0.28, 1.0, uRoomDim);

        float alpha = smoothstep(0.08, 0.26, mask) * smoothstep(0.02, 0.24, vStick);
        gl_FragColor = vec4(lit, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

export function createSplatterPointsMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uWallStick: { value: new THREE.Vector4(0, 0, 0, 0) },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      uRoomDim: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      attribute float aLayerIdx;
      attribute float aSize;

      uniform vec4 uWallStick;
      uniform float uPixelRatio;

      varying vec3 vColor;
      varying float vAlpha;

      void main() {
        vColor = aColor;
        int li = int(clamp(floor(aLayerIdx + 0.5), 0.0, 3.0));
        float stick = li == 0 ? uWallStick.x : (li == 1 ? uWallStick.y : (li == 2 ? uWallStick.z : uWallStick.w));
        vAlpha = smoothstep(0.05, 0.45, stick);

        gl_PointSize = clamp(aSize * uPixelRatio, 1.3, 3.8 * uPixelRatio) * step(0.02, vAlpha);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uRoomDim;
      varying vec3 vColor;
      varying float vAlpha;

      void main() {
        if (vAlpha < 0.02) discard;
        vec2 d = gl_PointCoord * 2.0 - 1.0;
        float r = length(d);
        if (r > 1.0) discard;
        float alpha = smoothstep(1.0, 0.35, r) * vAlpha * 0.86;
        vec3 col = vColor * mix(0.28, 1.0, uRoomDim);
        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

/**
 * One flying layer (video, picture, text or demo card) with a smoke edge.
 *
 * The quad is larger than the media by `uPad` on each side, so smoke can drift
 * past the media's border. Smoke takes its colour from the media at the nearest
 * edge point, so each side of a layer smokes in that side's own colours.
 * The media itself stays sharp: only a thin, noisy edge is eaten, and the outer
 * band lets dark areas go semi-transparent so layers blend like a film collage.
 */
export function createLayerShaderMaterial(tex: THREE.Texture, lowTier: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    defines: lowTier ? { LOW_TIER: 1 } : {},
    uniforms: {
      uTex: { value: tex },
      uIsVideo: { value: 0 }, // video textures are not decoded by the GPU; decode in the shader
      uHasAlpha: { value: 0 }, // PNG cut-outs and text keep their own silhouette
      uPad: { value: LAYER_PAD },
      uAspect: { value: 16 / 9 },
      uTime: { value: 0 },
      uProgress: { value: 0 }, // 0 emerging at the front -> 1 settled at the back
      uVisibility: { value: 0 },
      uSmokeBlend: { value: 0.6 }, // 0 = clean edges, 1 = full smoke edge
      uSeed: { value: 0 },
      uEntrance: { value: 0 }, // 0 smoke sweep, 1 brush strokes, 2 soft fade, 3 rise
      uGhost: { value: 0 }, // 0 = the layer itself; > 0 = a see-through "spirit" echo of it, this strong
      uFocus: { value: new THREE.Vector3(0.5, 0.5, 0.32) }, // echo's subject in media coords (x, y up) and radius
      uCrop: { value: new THREE.Vector4(0, 0, 1, 1) }, // the real picture inside the texture (black bars left out)
      uText: { value: new THREE.Vector4(0, 0, 0, -1) }, // text layers: top pad, line height, lines, reveal (0 write, 1 type, 2 fade); w < 0 not text
      uLeak: { value: 0 }, // film light leaks on the edges: 0 off, 1 on
      uLeakA: { value: new THREE.Color(1, 0.45, 0.12) }, // this layer's two light-leak colours
      uLeakB: { value: new THREE.Color(0.75, 0.2, 0.85) },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uGhost;
      uniform float uEntrance;
      uniform vec3 uFocus;
      uniform sampler2D uTex;
      uniform vec4 uCrop;
      uniform vec4 uText;
      uniform float uIsVideo;
      uniform float uHasAlpha;
      uniform float uPad;
      uniform float uAspect;
      uniform float uTime;
      uniform float uProgress;
      uniform float uVisibility;
      uniform float uSmokeBlend;
      uniform float uSeed;
      uniform float uLeak;
      uniform vec3 uLeakA;
      uniform vec3 uLeakB;
      varying vec2 vUv;

      ${NOISE_GLSL}

      vec3 toLinear(vec3 c) {
        return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
      }
      vec4 media(vec2 uv) {
        vec2 c = mix(uCrop.xy, uCrop.zw, clamp(uv, 0.0, 1.0));
        vec4 t = texture2D(uTex, clamp(c, uCrop.xy + 0.002, uCrop.zw - 0.002));
        if (uIsVideo > 0.5) t.rgb = toLinear(t.rgb);
        if (uHasAlpha < 0.5) t.a = 1.0;
        return t;
      }
      // The same, softened: one read from the texture's smaller (mipmap) versions. Out-of-focus look
      // for the cost of a single sample, instead of averaging several reads.
      vec4 mediaSoft(vec2 uv, float bias) {
        vec2 c = mix(uCrop.xy, uCrop.zw, clamp(uv, 0.0, 1.0));
        vec4 t = texture2D(uTex, clamp(c, uCrop.xy + 0.002, uCrop.zw - 0.002), bias);
        if (uIsVideo > 0.5) t.rgb = toLinear(t.rgb);
        if (uHasAlpha < 0.5) t.a = 1.0;
        return t;
      }

      void main() {
        if (uVisibility < 0.01) discard;
        float span = 1.0 + 2.0 * uPad;
        vec2 m = (vUv - 0.5) * span + 0.5;               // media coordinates, 0..1 inside the media
        vec2 edge2 = min(m, 1.0 - m);
        float inside = min(edge2.x, edge2.y);             // > 0 inside the media rectangle
        vec2 outV = max(max(-m, m - 1.0), 0.0);
        float outside = length(outV * vec2(uAspect, 1.0) / max(uAspect, 1.0)) / uPad; // 0 at the edge, ~1 at the quad border

        // Smoke field: slow domain-warped noise drifting upward, unique per layer.
        vec2 sp = vUv * vec2(uAspect, 1.0) * 1.6;
        vec2 flow = vec2(uSeed * 3.7 + sin(uTime * 0.21) * 0.3, -uTime * 0.24);
        #ifdef LOW_TIER
          float smoke = fbm4(sp * 2.2 + flow + vec2(uTime * 0.05, 0.0));
          vec2 warp = vec2(smoke, 1.0 - smoke);
        #else
          vec2 warp = vec2(fbm4(sp * 1.7 + flow), fbm4(sp * 1.7 - flow * 0.8 + vec2(5.2, uSeed)));
          float smoke = fbm4(sp * 2.4 + warp * 1.5 + vec2(uTime * 0.05, -uTime * 0.3));
        #endif

        // Entrance: smoke forms first, then the media sweeps in out of it. Exit fades both.
        float smokeIn = smoothstep(0.0, 0.10, uProgress);
        float ang = 0.52 + uSeed * 1.7;
        vec2 dir = vec2(cos(ang), sin(ang));
        float order = clamp(dot(m - 0.5, dir) * 0.6 + 0.5 + (smoke - 0.5) * 0.18, 0.0, 1.0);
        float sweep = clamp((smoothstep(0.02, 0.30, uProgress) * 1.5 - order + 0.25) / 0.5, 0.0, 1.0);
        float reveal = sweep * sweep * sweep * (sweep * (sweep * 6.0 - 15.0) + 10.0);
        float grow = smoothstep(0.02, 0.30, uProgress);
        if (uEntrance > 0.5 && uEntrance < 1.5) {
          // Dry-brush reveal: five thick strokes, each at its own random angle (new every layer and
          // every viewing), growing out from the centre of the layer, with bristle streaks along the
          // stroke and ragged, dry edges. They start as the layer leaves the camera and overlap until
          // the whole picture is painted.
          float brushT = smoothstep(0.0, 0.26, uProgress);
          float painted = 0.0;
          for (int k = 0; k < 5; k++) {
            float fk = float(k);
            float r1 = fract(sin((uSeed + fk) * 91.37) * 43758.5453);
            float r2 = fract(sin((uSeed + fk) * 47.11 + 3.1) * 24634.6345);
            float r3 = fract(sin((uSeed + fk) * 13.73 + 7.7) * 12345.6789);
            float ang = r1 * 3.14159;
            vec2 dir = vec2(cos(ang), sin(ang));
            vec2 rel = (m - 0.5 - (vec2(r2, r3) - 0.5) * 0.35) * vec2(uAspect / max(uAspect, 1.0), 1.0);
            float u = dot(rel, dir);                      // along the stroke
            float v = dot(rel, vec2(-dir.y, dir.x));       // across it
            float sk = clamp(brushT * 2.2 - fk * 0.28, 0.0, 1.0);
            sk = 1.0 - (1.0 - sk) * (1.0 - sk);            // fast start, slows as it finishes
            // Broad, blotchy paint texture (no fine lines along the stroke, which read as light rays).
            float bristle = fbm4(vec2(u * 3.0, v * 5.0) + uSeed * 3.0 + fk * 5.0);
            // Soft-edged strokes: wide feathered sides and tips that fade out (no sharp shards or spikes).
            float width = (0.2 + r2 * 0.14) * (0.88 + 0.24 * bristle);
            float side = 1.0 - smoothstep(width * 0.45, width * 1.1, abs(v) + (bristle - 0.5) * 0.03);
            float reach = sk * 0.95;
            float tip = 1.0 - smoothstep(reach - 0.22, reach + 0.06, abs(u) + (fbm4(vec2(v * 9.0, u * 3.0) + fk) - 0.5) * 0.1);
            // Inside the stroke the paint is a little streaky until it settles.
            // Only a faint hint of bristles (strong parallel lines read as light rays).
            float streak = mix(0.9 + 0.1 * smoothstep(0.35, 0.6, bristle), 1.0, smoothstep(0.5, 0.9, sk));
            painted = max(painted, side * tip * streak);
          }
          reveal = max(painted, smoothstep(0.82, 1.0, brushT));
        } else if (uEntrance > 1.5 && uEntrance < 2.5) {
          reveal = grow * grow * (3.0 - 2.0 * grow);
        } else if (uEntrance > 2.5) {
          // Rises up from the bottom edge with a smoky front.
          reveal = smoothstep(0.0, 0.12, grow * 1.2 - m.y - (smoke - 0.5) * 0.1);
        }
        float exitFade = 1.0 - smoothstep(0.80, 1.0, uProgress);

        // Text writes itself in: line by line, left to right, with a bright pen tip at the front
        // (or typed in letter steps). Echoes of text are off, so this is only the layer itself.
        float pen = 0.0;
        if (uText.w > -0.5 && uText.w < 1.5) {
          float n = max(uText.z, 1.0);
          float wr = smoothstep(0.02, 0.36, uProgress) * 1.03;
          float li = clamp(floor((1.0 - m.y - uText.x) / max(uText.y, 0.01)), 0.0, n - 1.0);
          float typed = uText.w > 0.5 ? 1.0 : 0.0;
          float xo = mix(m.x, floor(m.x * 30.0) / 30.0, typed);
          float order = (li + clamp(xo, 0.0, 1.0)) / n;
          float soft = mix(0.03, 0.002, typed) / n;
          reveal = 1.0 - smoothstep(wr - soft, wr, order);
          float d = (order - wr) * n * 18.0;
          pen = exp(-d * d) * (1.0 - typed) * (1.0 - smoothstep(0.95, 1.03, wr));
        }

        // Depth focus: the middle of a layer stays sharp; only its edges go softly out of focus, more the
        // further back it is (echoes a touch softer all over), like a lens focused on the subject.
        float edgeDist = max(min(min(m.x, 1.0 - m.x), min(m.y, 1.0 - m.y)), 0.0);
        float edgeSoft = 1.0 - smoothstep(0.0, 0.16, edgeDist);
        float depthAmt = smoothstep(0.25, 0.9, uProgress);
        float dof = (uGhost > 0.0 ? 1.4 : 0.0) + edgeSoft * (0.6 + 1.6 * depthAmt);
        vec4 tex = dof > 0.15 ? mediaSoft(m, dof) : media(m);
        tex.rgb = mix(tex.rgb, vec3(1.0, 0.97, 0.9), pen * 0.7);
        // Soft colour glitch, like a gentle RGB split: magenta and cyan fringes that live mostly at the
        // frame's edges. Echoes keep a light, slowly breathing split; the layer itself only shows it
        // softly as it appears and as it fades away. No sliced rows or jumps: never harsh.
        float edgeBand = 1.0 - smoothstep(0.0, 0.22, max(inside, 0.0));
        float breatheG = 0.75 + 0.25 * sin(uTime * 1.3 + uSeed * 5.0);
        float glitch = uGhost > 0.0
          ? (0.35 + 0.65 * edgeBand) * breatheG
          : ((1.0 - smoothstep(0.0, 0.12, uProgress)) + smoothstep(0.84, 1.0, uProgress)) * (0.25 + 0.75 * edgeBand)
            // Soft colour split on the edges as the layer goes deeper (never in the middle of the picture).
            + edgeBand * (0.3 + 0.7 * smoothstep(0.25, 0.9, uProgress)) * 0.8;
        if (glitch > 0.01) {
          // Echoes carry a wider colour-glitch split (like a film-title ghost); the layer itself stays gentle.
          vec2 split = vec2(uGhost > 0.0 ? 0.017 : 0.0045, uGhost > 0.0 ? 0.004 : 0.0018) * glitch;
          vec4 cr = media(m + split);
          vec4 cb = media(m - split);
          // Blend towards the split instead of replacing the picture, so colours stay true.
          vec3 shifted = vec3(cr.r, tex.g, cb.b);
          // Echo fringes a little stronger: the red and blue copies push further apart.
          if (uGhost > 0.0) shifted += (vec3(cr.r, 0.0, cb.b) - vec3(tex.r, 0.0, tex.b)) * 0.35;
          tex = vec4(mix(tex.rgb, shifted, 0.85), max(tex.a, max(cr.a, cb.a) * 0.6));
        }
        float inRect = step(0.0, inside);

        // Soft, smoky edge: the picture melts into the smoke over a band, never a cut line.
        // (inside is per axis, so the band is measured on the short side for wide media too.)
        float feather = mix(0.035, 0.11, uSmokeBlend);
        float edgeMask = smoothstep(0.0, feather, inside + (smoke - 0.5) * feather * 1.1);
        edgeMask = edgeMask * edgeMask * (3.0 - 2.0 * edgeMask);
        // Collage blend: in the outer band only, dark areas turn semi-transparent.
        float luma = dot(tex.rgb, vec3(0.2126, 0.7152, 0.0722));
        float band = 1.0 - smoothstep(0.0, 0.2, inside);
        // Only once the layer has moved back: up front it stays fully clear.
        float collage = mix(1.0, mix(0.3, 1.0, smoothstep(0.015, 0.16, luma)), band * uSmokeBlend * 0.85 * smoothstep(0.15, 0.55, uProgress));
        float mediaA = edgeMask * collage * tex.a * inRect * reveal;
        // Returning cards break into fine grains as their own particle cohort takes over.
        // The mask is deliberately much finer than the smoke, so it reads as particles,
        // not as a second wipe or a hard rectangular fade.
        float returnDust = smoothstep(0.62, 0.90, uProgress) * (1.0 - uGhost);
        float cardRemain = 1.0;
        if (returnDust > 0.0) {
          float grain = fbm4(floor(m * vec2(92.0 * max(uAspect, 1.0), 92.0)) + vec2(uSeed * 9.0, 4.7));
          cardRemain = 1.0 - smoothstep(grain - 0.14, grain + 0.14, returnDust);
        }
        mediaA *= cardRemain;
        // Soft vignette edges, like a feathered photo: a picture or video fades out to nothing over a wide
        // band (30% of its short side), so its real frame size cannot be seen; the middle stays exactly as
        // it is. Per side, eased twice, so there is no line anywhere, also not at the corners.
        float leakBand = 0.0;
        if (uHasAlpha < 0.5 && uGhost <= 0.0) {
          float shortL = min(uAspect, 1.0);
          float bandW = 0.3 * shortL;
          float ex = smoothstep(0.0, bandW / uAspect, edge2.x);
          float ey = smoothstep(0.0, bandW, edge2.y);
          float edgeT = ex * ey;
          edgeT = edgeT * edgeT * (3.0 - 2.0 * edgeT);
          mediaA *= edgeT;
          // Film light leak, part 1: the leak light lives inside that band, strongest in its middle and
          // gone at both ends (never a lit line at the very edge).
          leakBand = 4.0 * edgeT * (1.0 - edgeT) * uLeak;
        }

        // Smoke colour from the media at the nearest edge point (rectangles) or around the silhouette (cut-outs).
        vec3 edgeCol;
        float aura;
        float ink = 0.0;
        vec3 inkCol = vec3(0.0);
        if (uHasAlpha > 0.5) {
          float acc = 0.0;
          vec3 col = vec3(0.0);
          float r = mix(0.018, 0.055, uSmokeBlend);
          for (int i = 0; i < 6; i++) {
            float a = float(i) * 1.0472 + smoke * 2.0 + uSeed;
            vec2 o = m + vec2(cos(a) / uAspect, sin(a)) * r * (1.0 + float(i - (i / 2) * 2));
            vec4 s = media(o);
            float w = s.a * step(0.0, min(min(o.x, 1.0 - o.x), min(o.y, 1.0 - o.y)));
            acc += w; col += s.rgb * w;
          }
          edgeCol = col / max(acc, 0.001);
          aura = (acc / 6.0) * (1.0 - tex.a * inRect);
          #ifndef LOW_TIER
            // Watercolour ink clouds behind a cut-out subject, in the colours of its own edges.
            float inkAcc = 0.0;
            vec3 inkSum = vec3(0.0);
            for (int i = 0; i < 8; i++) {
              float a = float(i) * 0.785 + smoke * 3.0 + uSeed;
              vec2 o = m + vec2(cos(a) / uAspect, sin(a)) * (0.07 + 0.08 * fract(float(i) * 0.37 + smoke));
              vec4 sI = media(o);
              float w = sI.a * step(0.0, min(min(o.x, 1.0 - o.x), min(o.y, 1.0 - o.y)));
              inkAcc += w; inkSum += sI.rgb * w;
            }
            float blot = smoothstep(0.38, 0.72, fbm4(m * 3.2 + vec2(uSeed * 2.0 + sin(uTime * 0.17) * 0.4, uTime * 0.14)));
            ink = (inkAcc / 8.0) * (1.0 - tex.a * inRect) * blot;
            vec3 ic = inkSum / max(inkAcc, 0.001);
            float il = dot(ic, vec3(0.2126, 0.7152, 0.0722));
            inkCol = clamp(mix(vec3(il), ic, 1.6) * 1.15, 0.0, 1.0); // a little richer, like wet ink
          #endif
        } else {
          float reach = 1.0 - smoothstep(0.0, 1.0, outside + (0.55 - smoke) * 0.55);
          aura = max(reach * (1.0 - inRect), (1.0 - edgeMask) * inRect);
          edgeCol = tex.rgb;
          // Only where the haze shows (the band round the edge): the middle of the layer skips these reads.
          if (aura > 0.002) {
            vec2 near = clamp(m + (warp - 0.5) * 0.05, 0.012, 0.988);
            vec2 inward = normalize(vec2(0.5) - near + 0.0001);
            #ifdef LOW_TIER
              edgeCol = media(near + inward * 0.03).rgb;
            #else
              edgeCol = (media(near).rgb + media(near + inward * 0.035).rgb + media(near + inward * 0.08).rgb) / 3.0;
            #endif
          }
        }
        aura *= smoothstep(0.32, 0.72, smoke + 0.12) * smokeIn;
        // The haze must be gone before the quad ends on every side, or its border shows as a straight line.
        vec2 toBorder = outV / uPad;
        aura *= (1.0 - smoothstep(0.45, 0.92, toBorder.x)) * (1.0 - smoothstep(0.45, 0.92, toBorder.y));
        // A light in-card haze; the volumetric smoke comes from the 3D puffs around the layer.
        // Pictures and videos already fade softly into the room; a light haze in their edge colour there would
        // read as a pale rim, so they keep only a trace of it (cut-outs keep their full aura).
        float auraA = aura * uSmokeBlend * 0.3 * (1.0 - mediaA) * mix(1.0, 0.55, returnDust) * mix(0.3, 1.0, uHasAlpha);
        float inkA = ink * 0.7 * (0.4 + 0.6 * uSmokeBlend) * smokeIn * (1.0 - mediaA);

        // Clear at the front; blends away (lower opacity) as it travels back into the picture.
        float depthFade = mix(1.0, 0.45, smoothstep(0.3, 0.95, uProgress));
        float alpha = (mediaA + auraA * smoothstep(0.1, 0.4, uProgress) + inkA) * exitFade * uVisibility * depthFade;
        if (uGhost > 0.0) {
          // Spirit echo: its own subject stays in focus, the rest of it fades away.
          vec2 d = (m - uFocus.xy) * vec2(uAspect, 1.0) / max(uAspect, 1.0);
          float focus = 1.0 - smoothstep(uFocus.z * 0.45, uFocus.z, length(d) + (smoke - 0.5) * 0.08);
          // Wide, smoky edges: an echo melts into the smoke and the layers around it, never a hard rectangle.
          float soft = smoothstep(0.0, 0.22, inside + (smoke - 0.5) * 0.12);
          alpha *= uGhost * mix(0.16, 1.0, focus) * soft;
        }
        // Pure media colour at that spot of the edge, only shaded by the smoke's thickness.
        vec3 smokeCol = edgeCol * (0.85 + 0.4 * smoke);
        vec3 col = (tex.rgb * mediaA + smokeCol * auraA + inkCol * inkA) / max(mediaA + auraA + inkA, 0.0001);
        if (uGhost > 0.0) {
          // Lighter and softer in colour than the layer, so it reads as its spirit.
          float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
          col = mix(col, vec3(l) * 1.1 + col * 0.12, 0.38) * 1.08;
        }
        // Film light leak, part 2: soft colours drift slowly along the see-through band, lighting it like a
        // light leak on film (screen blend, so it only ever brightens). They come and go, never covering the
        // whole edge at once (no streaks or rays). Each layer has its own two colours. Only a few sines.
        if (leakBand > 0.002) {
          float lt = uTime * 0.16 + uSeed * 5.0;
          vec2 q = m * vec2(uAspect / max(uAspect, 1.0), 1.0);
          float wave = sin(q.x * 3.1 + lt * 1.3 + sin(q.y * 2.4 - lt) * 1.6) * 0.5 + 0.5;
          float wave2 = sin(q.y * 2.7 - lt * 0.9 + sin(q.x * 1.9 + lt * 0.7) * 1.4 + uSeed) * 0.5 + 0.5;
          float cover = smoothstep(0.55, 1.05, wave * 0.6 + wave2 * 0.55);
          vec3 lc = mix(uLeakA, uLeakB, smoothstep(0.2, 0.8, wave2));
          float leakAmt = leakBand * cover * 0.75 * smoothstep(0.08, 0.3, uProgress);
          // Only a soft tint of the picture's own pixels inside the fade: no light is added where the picture is
          // already see-through, so there is never a glowing rim or edge line.
          col = mix(col, 1.0 - (1.0 - col) * (1.0 - clamp(lc * 0.9, 0.0, 1.0)), clamp(leakAmt, 0.0, 1.0) * 0.6);
        }
        // Colour glow: soft light in the layer's own colours blooms at random places and random moments
        // (two independent rhythms, only some cycles light up), spilling a little past the edges.
        if (uGhost <= 0.0) {
          float glowSum = 0.0;
          vec3 glowCol = vec3(0.0);
          for (int g = 0; g < 2; g++) {
            float fg = float(g);
            float gt = uTime * (0.23 + 0.11 * fg) + uSeed * (3.0 + fg * 7.0);
            float cycle = floor(gt);
            float ph = fract(gt);
            float h1 = fract(sin((cycle + uSeed * 13.0 + fg * 31.0) * 12.9898) * 43758.5453);
            float h2 = fract(sin((cycle + uSeed * 7.0 + fg * 17.0) * 78.233) * 12345.6789);
            float h3 = fract(sin((cycle + uSeed * 3.0 + fg * 5.0) * 3.17) * 9531.3);
            float on = step(0.4, h3);
            float pulse = sin(ph * 3.14159); pulse *= pulse;
            // Same for every pixel of the layer: when this glow is off, skip its work entirely.
            if (on * pulse < 0.02) continue;
            vec2 cpos = vec2(mix(-0.05, 1.05, h1), mix(-0.05, 1.05, h2));
            vec2 dd = (m - cpos) * vec2(uAspect / max(uAspect, 1.0), 1.0);
            float blob = exp(-dot(dd, dd) * mix(6.0, 14.0, h3)) * (0.7 + 0.6 * smoke) * pulse * on;
            // Read the picture only where a glow is actually lit (most of the time nothing is).
            if (blob > 0.004) {
              vec3 gc = media(clamp(cpos, 0.03, 0.97)).rgb;
              float gl = dot(gc, vec3(0.2126, 0.7152, 0.0722));
              gc = clamp(mix(vec3(gl), gc, 1.5) * 1.3 + 0.03, 0.0, 1.0);
              glowCol += gc * blob;
              glowSum += blob;
            }
          }
          float glowFade = exitFade * uVisibility * smoothstep(0.05, 0.25, uProgress) * (1.0 - returnDust);
          col += glowCol * 0.55 * glowFade;
          alpha = max(alpha, min(glowSum, 1.0) * 0.22 * glowFade * (1.0 - mediaA));
        }
        if (alpha < 0.003) discard;
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

/** Quad padding per side, as a fraction of the media, so smoke can drift past the edge. */
export const LAYER_PAD = 0.24;

/**
 * Real 3D smoke frame around a flying layer, like smoke billowing round the
 * border of a photo: camera-facing puffs at different depths (so the frame keeps
 * its volume when the view orbits), denser and lower along the bottom, extending
 * out past the edge. A few thinner wisps reach a little way in over the edge at
 * random spots; the middle of the picture or video stays clear. Each puff takes
 * its colour from the media at its own spot, live for videos.
 */
export interface LayerSmokeLayout { side: number; out: number; wisp: boolean; u: number; v: number }
export function layerSmokeLayout(count: number): LayerSmokeLayout[] {
  const rnd = (n: number) => { const x = Math.sin(n * 91.345 + 7.13) * 43758.5453; return x - Math.floor(x); };
  // Share of puffs per side: bottom pools the most smoke, then top, then the two sides.
  const share = [0.34, 0.2, 0.26, 0.2]; // bottom, right, top, left
  const perSide = share.map((s) => Math.max(1, Math.round(count * s)));
  while (perSide.reduce((a, b) => a + b, 0) > count) perSide[perSide.indexOf(Math.max(...perSide))]! -= 1;
  while (perSide.reduce((a, b) => a + b, 0) < count) perSide[0]! += 1;
  const out: LayerSmokeLayout[] = [];
  let i = 0;
  perSide.forEach((n, side) => {
    for (let k = 0; k < n; k++, i++) {
      const f = THREE.MathUtils.clamp((k + 0.5 + (rnd(i) - 0.5) * 0.8) / n, 0.02, 0.98);
      const [u, v] = side === 0 ? [f, 0] : side === 1 ? [1, f] : side === 2 ? [1 - f, 1] : [0, 1 - f];
      // About one in five reaches inward as a thin wisp; the rest build the frame outside.
      const wisp = rnd(i + 71) < 0.2;
      const reach = side === 0 ? 0.03 + rnd(i + 11) * 0.15 : 0.01 + rnd(i + 11) * 0.11;
      out.push({ side, u, v, wisp, out: wisp ? -(0.02 + rnd(i + 13) * 0.06) : reach });
    }
  });
  return out;
}

export function createLayerSmokeGeometry(count: number): THREE.InstancedBufferGeometry {
  const base = new THREE.PlaneGeometry(1, 1);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = base.index;
  geo.setAttribute('position', base.getAttribute('position'));
  geo.setAttribute('uv', base.getAttribute('uv'));
  const edge = new Float32Array(count * 2);
  const normal = new Float32Array(count * 2);
  const misc = new Float32Array(count * 4); // out (negative = wisp inside), depth, seed, size
  const rnd = (n: number) => { const x = Math.sin(n * 53.17 + 3.71) * 24634.6345; return x - Math.floor(x); };
  layerSmokeLayout(count).forEach((puff, i) => {
    const [nx, ny] = [[0, -1], [1, 0], [0, 1], [-1, 0]][puff.side]!;
    edge.set([puff.u, puff.v], i * 2);
    normal.set([nx!, ny!], i * 2);
    const size = puff.wisp ? 0.35 + rnd(i + 5) * 0.3 : (puff.side === 0 ? 0.75 : 0.6) + rnd(i + 5) * 0.55;
    misc.set([puff.out, (rnd(i + 23) - 0.5) * (puff.wisp ? 0.25 : 0.7), rnd(i + 37), size], i * 4);
  });
  geo.setAttribute('aEdge', new THREE.InstancedBufferAttribute(edge, 2));
  geo.setAttribute('aNormal', new THREE.InstancedBufferAttribute(normal, 2));
  geo.setAttribute('aMisc', new THREE.InstancedBufferAttribute(misc, 4));
  geo.instanceCount = count;
  return geo;
}

export function createLayerSmokeMaterial(tex: THREE.Texture, lowTier: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    defines: lowTier ? { LOW_TIER: 1 } : {},
    uniforms: {
      uTex: { value: tex },
      uIsVideo: { value: 0 },
      uHasAlpha: { value: 0 },
      uColor: { value: new THREE.Color(1, 1, 1) },
      uSpan: { value: 1 + 2 * LAYER_PAD },
      uSize: { value: 0.4 },
      uTime: { value: 0 },
      uProgress: { value: 0 },
      uVisibility: { value: 0 },
      uAmount: { value: 0.6 },
      uSeed: { value: 0 },
      uCrop: { value: new THREE.Vector4(0, 0, 1, 1) },
    },
    vertexShader: /* glsl */ `
      attribute vec2 aEdge;
      attribute vec2 aNormal;
      attribute vec4 aMisc;
      uniform float uSpan;
      uniform float uSize;
      uniform float uTime;
      uniform float uSeed;
      varying vec2 vUv;
      varying vec2 vSample;
      varying float vSeed;
      varying float vWisp;
      varying float vLife;
      void main() {
        vUv = uv;
        vWisp = step(aMisc.x, 0.0);
        float seed = fract(aMisc.z + uSeed * 0.37);
        vSeed = seed;
        float t = uTime * (0.18 + seed * 0.2) + seed * 6.2831;
        // Live smoke: every puff is born at the edge, rolls outward and rises, swells and thins away,
        // then is born again (own speed and moment), so the border is always moving, never a painted mark.
        float life = fract(uTime * mix(0.09, 0.2, fract(seed * 7.13)) + seed);
        vLife = life;
        float breathe = vWisp > 0.5 ? 1.0 + 0.35 * sin(t) : 1.0 + 0.6 * sin(t);
        vec2 tangent = aNormal.yx * vec2(-1.0, 1.0);
        vec2 along = tangent * (0.04 * sin(t * 0.6) * vWisp + (life - 0.5) * 0.07 * (fract(seed * 3.7) - 0.5) * 2.0);
        along += aNormal * life * (vWisp > 0.5 ? 0.03 : 0.11) + vec2(0.0, life * life * 0.09);
        // Living edge: a small, never-repeating flutter (mixed frequencies per puff), like smoke in still air.
        vec2 flutter = vec2(sin(t * 1.7 + seed * 12.0) + 0.5 * sin(t * 2.9 + seed * 31.0),
                            cos(t * 1.3 + seed * 7.0) + 0.5 * cos(t * 3.3 + seed * 17.0)) * 0.011;
        vec2 m = aEdge + aNormal * aMisc.x * breathe + along + flutter + vec2(0.0, 0.025 * sin(t * 0.7) + 0.02 * max(0.0, -aNormal.y) * (0.5 + 0.5 * sin(t * 0.45)));
        vec3 local = vec3((m - 0.5) / uSpan, aMisc.y * (0.8 + 0.3 * sin(t * 0.5)));
        vec4 center = modelMatrix * vec4(local, 1.0);
        vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        float rot = seed * 6.2831 + uTime * (seed - 0.5) * 0.7;
        vec2 rp = mat2(cos(rot), sin(rot), -sin(rot), cos(rot)) * position.xy;
        float size = uSize * aMisc.w * (1.0 + 0.12 * sin(t * 1.3)) * mix(0.7, 1.4, life);
        // Colour from the media at this spot: just inside the edge for the frame, right underneath for a wisp.
        vSample = clamp(vWisp > 0.5 ? m - aNormal * 0.02 : aEdge - aNormal * 0.05 + aNormal.yx * 0.03 * sin(t * 0.4), 0.02, 0.98);
        gl_Position = projectionMatrix * viewMatrix * vec4(center.xyz + (camRight * rp.x + camUp * rp.y) * size, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uTex;
      uniform float uIsVideo;
      uniform float uHasAlpha;
      uniform vec3 uColor;
      uniform vec4 uCrop;
      uniform float uTime;
      uniform float uProgress;
      uniform float uVisibility;
      uniform float uAmount;
      varying vec2 vUv;
      varying vec2 vSample;
      varying float vSeed;
      varying float vWisp;
      varying float vLife;

      ${NOISE_GLSL}

      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        if (r > 1.0 || uVisibility < 0.01) discard;
        // Inner churn: the pattern keeps flowing and curling, so the smoke never looks flat or frozen.
        vec2 drift = vec2(vSeed * 9.0 + sin(uTime * 0.4 + vSeed * 6.0) * 0.6, -uTime * 0.32);
        #ifdef LOW_TIER
          float f = fbm4(p * 1.6 + drift);
          float lit = 0.5;
        #else
          // Domain-warped noise curls the smoke; "billows" (1 - |2n - 1|) give it the rolling, cauliflower edges.
          vec2 q = vec2(fbm4(p * 1.5 + drift), fbm4(p * 1.5 + vec2(4.2 + uTime * 0.11, vSeed * 5.0 + uTime * 0.25)));
          float n = fbm4(p * 2.0 + q * 1.6);
          float billow = 1.0 - abs(n * 2.0 - 1.0);
          float f = mix(n, billow, 0.45);
          // Light from above: billow tops a little brighter, undersides a little deeper (no extra noise pass).
          float lit = clamp(0.5 + p.y * 0.3 + (billow - 0.5) * 0.7, 0.0, 1.0);
        #endif
        float falloff = smoothstep(1.0, 0.15, r);
        float density = vWisp > 0.5
          ? smoothstep(0.42, 0.78, f * falloff * 1.5)      // thin, broken wisps over the edge
          : smoothstep(0.22, 0.75, f * falloff * 1.45);    // fuller billows making the frame
        float envelope = smoothstep(0.0, 0.12, uProgress) * (1.0 - smoothstep(0.78, 1.0, uProgress));
        // Born softly, thins away as it rises (the life cycle above), so nothing pops.
        float lifeFade = smoothstep(0.0, 0.18, vLife) * (1.0 - smoothstep(0.6, 1.0, vLife));
        float alpha = density * envelope * uVisibility * uAmount * mix(0.56, 0.36, vWisp) * mix(0.35, 1.0, lifeFade) * 1.15;
        if (alpha < 0.004) discard;
        // The media's own colour at this part of its edge, averaged over a short stretch so it is the edge's
        // true colour (not one stray pixel), live for videos.
        vec2 tangentS = vec2(0.035, 0.035) * vec2(1.0, -1.0);
        vec3 c = (texture2D(uTex, mix(uCrop.xy, uCrop.zw, vSample)).rgb
          + texture2D(uTex, mix(uCrop.xy, uCrop.zw, clamp(vSample + tangentS, 0.01, 0.99))).rgb
          + texture2D(uTex, mix(uCrop.xy, uCrop.zw, clamp(vSample - tangentS, 0.01, 0.99))).rgb) / 3.0;
        if (uIsVideo > 0.5) c = mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
        c = mix(c, uColor, uHasAlpha);
        // Keep the media's own hue. Smoke from near-black edges thins out instead of turning grey:
        // grey puffs read as dirty blobs on a real wall.
        float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
        alpha *= mix(0.25, 1.0, smoothstep(0.02, 0.2, luma));
        c = c * (1.0 + 0.5 * (1.0 - smoothstep(0.0, 0.2, luma)));
        c *= mix(0.9, 1.1, lit) * mix(0.95, 1.05, f);
        gl_FragColor = vec4(c, min(alpha, 0.68));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

/**
 * Screen light leak: soft film light (no grain or dust) fixed in the space around the picture, in the
 * colours of the layer in front. Each pixel works out the direction it looks in: straight at the picture
 * it is clear, round the picture the leak glows (so it sits at the screen edges when you face the
 * picture), turning the phone brings other parts of it into view, and facing away it softly fades to
 * nothing. One full-screen pass, added as light (works over the camera feed too).
 */
export function createScreenLeakMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    uniforms: {
      uTime: { value: 0 },
      uAmount: { value: 0 },
      uTan: { value: new THREE.Vector2(0.4, 0.4) }, // tan of half the view angle, across and up
      uCamRot: { value: new THREE.Matrix3() }, // camera turn (view space to world)
      uArtDir: { value: new THREE.Vector3(0, 0, -1) }, // from the camera to the picture, world space
      // Film light-leak colours only (amber, red, magenta, violet, teal): each light cloud has its own.
      uFilm: { value: [new THREE.Color(1.0, 0.5, 0.12), new THREE.Color(0.95, 0.2, 0.12), new THREE.Color(0.9, 0.22, 0.6),
        new THREE.Color(0.5, 0.24, 0.95), new THREE.Color(0.15, 0.62, 0.75)] },
    },
    vertexShader: /* glsl */ `
      uniform vec2 uTan;
      uniform mat3 uCamRot;
      varying vec3 vRay;
      void main() {
        vec2 ndc = position.xy * 2.0;
        vRay = uCamRot * vec3(ndc.x * uTan.x, ndc.y * uTan.y, -1.0);
        gl_Position = vec4(ndc, 0.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uAmount;
      uniform vec3 uArtDir;
      uniform vec3 uFilm[5];
      varying vec3 vRay;

      void main() {
        vec3 d = normalize(vRay);
        // Angle away from the picture: clear on it, glowing round it, gone behind the viewer.
        float a = acos(clamp(dot(d, uArtDir), -1.0, 1.0));
        float ring = smoothstep(0.1, 0.42, a) * (1.0 - smoothstep(1.2, 1.85, a));
        if (ring < 0.004 || uAmount < 0.004) discard;
        // Five soft clouds of coloured light drift through the space round the picture, each on its own slow,
        // wandering path (like the flying particles): out and back from the picture, round it, swelling
        // and fading on their own rhythms. No rays, streaks or fixed pattern.
        vec3 side = normalize(cross(vec3(0.0, 1.0, 0.0), uArtDir) + vec3(1e-4, 0.0, 0.0));
        vec3 up = cross(uArtDir, side);
        float t = uTime;
        float light = 0.0;
        vec3 colSum = vec3(0.0);
        for (int i = 0; i < 5; i++) {
          float fi = float(i);
          float h = fract(sin(fi * 12.9898 + 4.1) * 43758.5453);
          // Wanders at random round the room: out and back, round and round, at its own uneven pace.
          float away = 0.65 + 0.42 * sin(t * (0.045 + 0.02 * h) + fi * 1.9) + 0.16 * sin(t * (0.1 + 0.03 * fi) + h * 6.0);
          float aroundA = fi * 1.2566 + t * (0.035 + 0.03 * h) * (h > 0.5 ? 1.0 : -1.0)
            + 1.1 * sin(t * (0.04 + 0.015 * fi) + fi * 2.7) + 0.5 * sin(t * 0.09 + h * 11.0);
          vec3 cdir = cos(away) * uArtDir + sin(away) * (cos(aroundA) * side + sin(aroundA) * up);
          float r = 0.38 + 0.14 * sin(t * 0.13 + fi * 2.2); // large and very soft
          float g = exp(-(1.0 - dot(d, cdir)) * 2.0 / (r * r));
          float breathe = 0.5 + 0.5 * sin(t * (0.09 + 0.05 * h) + fi * 2.4);
          g *= breathe * breathe;
          light += g;
          // Its film colour drifts slowly towards another film colour and back.
          colSum += g * mix(uFilm[i], uFilm[4 - i], 0.5 + 0.5 * sin(t * (0.03 + 0.01 * fi) + h * 9.0));
        }
        vec3 col = colSum / max(light, 0.0001);
        light *= ring;
        // Like a real film burn: where the light is strongest its core runs to a warm white.
        col = mix(col, vec3(1.0, 0.9, 0.74), smoothstep(0.6, 1.4, light) * 0.3);
        float alpha = clamp(light, 0.0, 1.0) * uAmount;
        if (alpha < 0.003) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}
