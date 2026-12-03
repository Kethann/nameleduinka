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
    uniforms: {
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

        gl_FragColor = vec4(col, 1.0);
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

        gl_Position = projectionMatrix * viewMatrix * vec4(finalPos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uSmokeDensity;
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

        float alpha = density * vAlpha * 0.26 * uSmokeDensity;
        if (alpha < 0.005) discard;

        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.68));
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

export function createDepthMediaShaderMaterial(
  tex: THREE.Texture,
  rimColor: THREE.Color,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTex: { value: tex },
      uTime: { value: 0.0 },
      uProgress: { value: 0.0 }, // 0 (front camera) -> 1 (glides backward into frame)
      uVisibility: { value: 0.0 }, // 0..1 overall queue visibility
      uSmokeBlend: { value: 0.78 }, // 0.25..1.00
      uRimColor: { value: rimColor.clone() },
      uIsPng: { value: 0.0 },
      uSeed: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uTex;
      uniform float uTime;
      uniform float uProgress;
      uniform float uVisibility;
      uniform float uSmokeBlend;
      uniform vec3 uRimColor;
      uniform float uIsPng;
      uniform float uSeed;
      varying vec2 vUv;

      ${NOISE_GLSL}

      void main() {
        if (uVisibility < 0.01) discard;

        vec2 p = vUv * 2.0 - 1.0;

        // Fade before the supporting quad: an oval contour cannot expose rectangular corners.
        float rectEdge = 1.0 - smoothstep(0.72, 0.98, length(p));
        if (rectEdge < 0.004) discard;

        vec4 texel = texture2D(uTex, vUv);
        float srcAlpha = uIsPng > 0.5 ? texel.a : 1.0;

        float ellip = length(p * vec2(1.04, 1.08));

        // 4-octave domain-warped FBM smoke for ultra-soft organic perimeter
        vec2 swirlDrift = vec2(sin(uTime * 0.18 + uSeed * 5.0) * 0.12, uTime * 0.10);
        vec2 warp = vec2(
          fbm4(vUv * 2.8 + swirlDrift + vec2(uTime * 0.14, uSeed * 4.1)),
          fbm4(vUv * 2.8 - swirlDrift * 0.6 + vec2(-uTime * 0.12, uSeed * 7.3 + 2.5))
        );
        float smoke = fbm4(vUv * 3.6 + warp * 1.25 + vec2(uTime * 0.08, -uTime * 0.06));

        // Broad, continuous feathered reveal; bristles only add subtle edge variation.
        float ang = 0.52 + uSeed * 1.7;
        float ca = cos(ang);
        float sa = sin(ang);
        vec2 brushUv = vec2(vUv.x * ca - vUv.y * sa, vUv.x * sa + vUv.y * ca);
        // Continuous elongated bristles, never quantized image tiles or square patch reveals.
        float bristle = fbm4(vec2(brushUv.x * 2.0, brushUv.y * 24.0) + uSeed * 7.1);
        float sweep = dot(vUv - 0.5, vec2(ca, sa)) * 0.65 + 0.5;
        float sectionOrder = clamp(sweep * 0.88 + bristle * 0.12, 0.0, 1.0);
        float revealT = smoothstep(0.0, 0.48, uProgress);
        float entryFade = smoothstep(0.0, 0.24, uProgress);
        float feather = clamp((revealT * 1.48 - sectionOrder + 0.24) / 0.48, 0.0, 1.0);
        // Quintic easing has zero velocity and acceleration at both ends of the feather.
        float brushReveal = feather * feather * feather * (feather * (feather * 6.0 - 15.0) + 10.0) * entryFade;

        // Smooth fade as frame glides backward into the wall/final frame (0.74 -> 1.0)
        float exitFade = 1.0 - smoothstep(0.74, 1.0, uProgress);

        // Ultra-soft edge feathering for opaque images; preserve crisp interior silhouette for transparent PNGs
        float edgeRadius = mix(0.78, 0.52, uSmokeBlend * 0.65);
        float noiseFeather = (smoke - 0.48) * (0.48 * uSmokeBlend);
        float softBorder = smoothstep(edgeRadius + 0.24, edgeRadius - 0.46, ellip - noiseFeather) * rectEdge;
        float mask = (uIsPng > 0.5 ? srcAlpha * rectEdge : softBorder) * brushReveal;

        // Soft blended smoke aura around the image / PNG silhouette
        float auraBase = uIsPng > 0.5 ? smoothstep(0.02, 0.55, srcAlpha) * rectEdge : softBorder;
        float auraMask = smoothstep(0.98, edgeRadius - 0.20, ellip - noiseFeather * 1.15) * (1.0 - auraBase * 0.72) * rectEdge;
        float smokeAura = auraMask * smoothstep(0.16, 0.76, smoke) * revealT * entryFade * smoothstep(0.0, 0.25, uSmokeBlend);

        float alpha = (mask + smokeAura * 0.48 * (1.0 - mask)) * exitFade * uVisibility;
        if (alpha < 0.002) discard;

        // Crisp image sampling with subtle radial RGB chromatic aberration at outer edges
        vec2 radialDir = normalize(p + vec2(0.0001));
        float edgeFactor = smoothstep(0.42, 0.95, ellip);
        vec2 caDir = radialDir * edgeFactor * 0.011;
        float r = texture2D(uTex, clamp(vUv + caDir, 0.001, 0.999)).r;
        float g = texel.g;
        float b = texture2D(uTex, clamp(vUv - caDir, 0.001, 0.999)).b;
        vec3 mediaCol = vec3(r, g, b);

        // Blended front-back palette smoke color + local image light adaptability
        vec2 innerUv = clamp(mix(vUv, vec2(0.5), 0.26), 0.05, 0.95);
        vec3 localImgLight = texture2D(uTex, innerUv).rgb;
        vec3 adaptedSmokeCol = mix(uRimColor, localImgLight, uIsPng > 0.5 ? 0.25 : 0.48) * (0.78 + 0.48 * smoke);

        float imageWeight = smoothstep(0.08, 0.62, mask);
        vec3 finalCol = mix(adaptedSmokeCol, mediaCol, imageWeight);
        finalCol = mix(finalCol, adaptedSmokeCol * 1.12, clamp((1.0 - mask) * 0.48, 0.0, 0.62));

        gl_FragColor = vec4(finalCol, clamp(alpha, 0.0, 1.0));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}
