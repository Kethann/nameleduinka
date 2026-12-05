import * as THREE from 'three';
import type { LayerFrame } from './mediaQueue';

/** Most layers the particles follow at once (the queue has at most 6). */
export const PARTICLE_LAYERS = 6;

/**
 * Glowing particles through the whole room, anchored in the scene (so turning the phone or the view
 * shows real depth and parallax). Each one drifts at its own random speed and direction.
 *
 * About half of them are "gatherers": while a layer flies they join its smoky edges in the layer's
 * own colours; as the layer sinks into the picture they settle onto the picture itself, in depth and
 * in the picture's colours, forming it; then they drift off to the next layer.
 * Close to the camera they open up into soft bokeh discs.
 *
 * Everything moves on the GPU: one draw call, no per-frame buffer uploads.
 */
export class RoomParticles {
  readonly points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly settle = new Float32Array(PARTICLE_LAYERS);
  private readonly material: THREE.ShaderMaterial;

  constructor(count: number) {
    const geo = new THREE.BufferGeometry();
    const base = new Float32Array(count * 3);
    const rand = new Float32Array(count * 4);
    const role = new Float32Array(count * 3);
    // A stratified destination for every particle. Arrival times stay random,
    // but destinations tile the whole final frame with no accidental empty patches.
    const artUv = new Float32Array(count * 2);
    // Fixed seed per index: the same room every time a gallery opens on this device.
    const rnd = (n: number) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
    // Find a factor close to the portrait frame's 0.8 aspect. This gives every
    // row the same number of dots (5600 = 70×80, low tier 1800 = 40×45), rather
    // than leaving a sparse unfinished band at the bottom of the final image.
    let artCols = Math.ceil(Math.sqrt(count * 0.8));
    const maxCols = Math.ceil(Math.sqrt(count) * 1.5);
    while (artCols < maxCols && count % artCols !== 0) artCols++;
    const artRows = count % artCols === 0 ? count / artCols : Math.ceil(count / artCols);
    for (let i = 0; i < count; i++) {
      base.set([rnd(i * 3 + 1), rnd(i * 3 + 2), rnd(i * 3 + 3)], i * 3);
      // speed, phase, size, palette pick
      rand.set([rnd(i * 7 + 11), rnd(i * 7 + 12), rnd(i * 7 + 13), rnd(i * 7 + 14)], i * 4);
      // edge gatherer (0/1), assigned layer (0..1), where on its edge (0..1).
      // Every particle has an assigned layer: the free half becomes that layer's
      // fine settling dust instead of only drifting through the room.
      // About two in three gather on the layers' edges: the edges are made of moving light, smoke only softens them.
      role.set([rnd(i * 5 + 21) < 0.66 ? 1 : 0, rnd(i * 5 + 22), rnd(i * 5 + 23)], i * 3);
      const gx = i % artCols;
      const gy = Math.floor(i / artCols);
      // Keep each dot inside its own cell; the mild jitter stops the result reading as a rigid grid.
      artUv.set([(gx + 0.16 + rnd(i * 13 + 31) * 0.68) / artCols, (gy + 0.16 + rnd(i * 13 + 32) * 0.68) / artRows], i * 2);
    }
    geo.setAttribute('position', new THREE.BufferAttribute(base, 3));
    geo.setAttribute('aRand', new THREE.BufferAttribute(rand, 4));
    geo.setAttribute('aRole', new THREE.BufferAttribute(role, 3));
    geo.setAttribute('aArtUv', new THREE.BufferAttribute(artUv, 2));
    // The shader moves every particle anywhere in the room: never cull the cloud as a whole.
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);

    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uAmount: { value: 0 },
        uViewH: { value: 800 },
        uMaxPoint: { value: 128 },
        uBoxMin: { value: new THREE.Vector3(-4, -2, -0.2) },
        uBoxMax: { value: new THREE.Vector3(4, 3, 8) },
        uCenter: { value: new THREE.Vector3(0, 0, 0) },
        uLayerCount: { value: 0 },
        uLayerPos: { value: Array.from({ length: PARTICLE_LAYERS }, () => new THREE.Vector4()) },
        // Each layer's own half-width and half-height axes in world space (its tilt and turn included).
        uLayerAx: { value: Array.from({ length: PARTICLE_LAYERS }, () => new THREE.Vector3(0.5, 0, 0)) },
        uLayerAy: { value: Array.from({ length: PARTICLE_LAYERS }, () => new THREE.Vector3(0, 0.5, 0)) },
        uLayerCol: { value: Array.from({ length: PARTICLE_LAYERS * 4 }, () => new THREE.Color(1, 0.8, 0.5)) },
        uSettle: { value: Array.from({ length: PARTICLE_LAYERS }, () => 0) },
        uPalette: { value: Array.from({ length: 6 }, () => new THREE.Color(1, 0.78, 0.45)) },
        uArt: { value: null as THREE.Texture | null },
        uArtOn: { value: 0 },
        uArtMatrix: { value: new THREE.Matrix4() },
        uArtSize: { value: new THREE.Vector2(2.6, 3.25) },
        uArtRect: { value: new THREE.Vector4(0, 0, 1, 1) },
        uDepth: { value: null as THREE.Texture | null },
        uDepthOn: { value: 0 },
        uForm: { value: 0 },
      },
      vertexShader: /* glsl */ `
        attribute vec4 aRand;
        attribute vec3 aRole;
        attribute vec2 aArtUv;
        uniform float uTime;
        uniform float uAmount;
        uniform float uViewH;
        uniform float uMaxPoint;
        uniform vec3 uBoxMin;
        uniform vec3 uBoxMax;
        uniform vec3 uCenter;
        uniform int uLayerCount;
        uniform vec4 uLayerPos[${PARTICLE_LAYERS}];
        uniform vec3 uLayerAx[${PARTICLE_LAYERS}];
        uniform vec3 uLayerAy[${PARTICLE_LAYERS}];
        uniform vec3 uLayerCol[${PARTICLE_LAYERS * 4}];
        uniform float uSettle[${PARTICLE_LAYERS}];
        uniform vec3 uPalette[6];
        uniform sampler2D uArt;
        uniform float uArtOn;
        uniform mat4 uArtMatrix;
        uniform vec2 uArtSize;
        uniform vec4 uArtRect;
        uniform sampler2D uDepth;
        uniform float uDepthOn;
        uniform float uForm;
        varying vec3 vColor;
        varying float vAlpha;
        varying float vBokeh;

        // A point of the picture in real depth: the depth model's map when there is one (near = out of
        // the wall, towards the viewer), else a light guess from brightness. Colour is the picture's own.
        // pulse: this dot's own random glow rhythm (0..1), used where the picture is dark.
        vec3 artPoint(vec2 uv, float t, vec3 palCol, float pulse, out vec3 artCol) {
          vec3 art = texture2D(uArt, uv).rgb;
          float lum = dot(art, vec3(0.2126, 0.7152, 0.0722));
          // The depth map covers the picture itself (inside uArtRect), rows from the top.
          vec2 duv = (uv - uArtRect.xy) / max(uArtRect.zw - uArtRect.xy, vec2(0.001));
          float depth = uDepthOn > 0.5 ? texture2D(uDepth, vec2(duv.x, 1.0 - duv.y)).r * 0.5 : lum * 0.22;
          // Near-black parts of the picture would read as black holes in a picture made of light:
          // there each dot glows brighter in the picture's own palette, fading in and out at its own pace.
          float dark = 1.0 - smoothstep(0.025, 0.18, lum);
          vec3 glow = palCol * mix(0.35, 1.25, pulse * pulse);
          artCol = mix(art * 1.2 + 0.04, glow, dark);
          return (uArtMatrix * vec4((uv - 0.5) * uArtSize, 0.03 + depth + sin(t) * 0.008, 1.0)).xyz;
        }

        void main() {
          vec3 box = uBoxMax - uBoxMin;
          // Free drift: every particle has its own speed and heading (slightly rising, like warm air),
          // plus a slow sway, and wraps around the room so the air is never empty.
          float speed = mix(0.02, 0.24, aRand.x * aRand.x);
          float h = aRand.y * 6.2831;
          vec3 dir = normalize(vec3(sin(h), 0.25 + 0.6 * cos(h * 1.7 + 1.1), cos(h + 1.3)));
          float t = uTime * (0.15 + aRand.x * 0.45) + aRand.y * 40.0;
          vec3 sway = vec3(sin(t * 0.7), cos(t * 0.53), sin(t * 0.61 + 1.0)) * (0.05 + 0.12 * aRand.z);
          vec3 p01 = fract(position + (dir * speed * uTime + sway) / box);
          vec3 freePos = uBoxMin + p01 * box;
          // Fade in and out at the wrap so nothing pops.
          vec3 edgeFade = smoothstep(0.0, 0.05, p01) * smoothstep(1.0, 0.95, p01);
          float wrapFade = edgeFade.x * edgeFade.y * edgeFade.z;
          vec3 col = uPalette[int(aRand.w * 5.999)];
          // Flyers: half of the free particles really fly through the space, circling the picture on wide,
          // tilted loops at their own speed, height and direction, rising and dipping like sparks on warm air.
          if (aRole.x < 0.5 && fract(aRand.y * 13.7 + aRand.x * 3.1) < 0.5) {
            float ring = sqrt(position.x);
            float rx = mix(0.8, box.x * 0.5, ring);
            float zc = mix(uBoxMin.z, uBoxMax.z, 0.42);
            float rz = mix(0.5, (uBoxMax.z - uBoxMin.z) * 0.5, ring);
            float turn = position.z < 0.5 ? -1.0 : 1.0;
            float linear = mix(0.12, 0.62, aRand.x * aRand.x);
            float ang = aRand.y * 6.2831 + turn * uTime * linear / max(rx, 0.6);
            float tilt = (position.y - 0.5) * 0.5;
            float hy = mix(uBoxMin.y + 0.2, uBoxMax.y - 0.2, position.y);
            vec3 orbit = vec3(uCenter.x + cos(ang) * rx,
                              hy + sin(ang) * rz * tilt + sin(ang * 2.0 + aRand.z * 6.0) * 0.22 + sin(t * 0.8) * 0.12,
                              zc + sin(ang) * rz);
            freePos = orbit + sway * 1.4;
            wrapFade = 1.0;
          }

          vec3 pos = freePos;
          float gatherAmt = 0.0;
          float edgeLife = 1.0;
          // Random glow in and out for dots in the dark parts of the picture: own speed and phase, with rests.
          float darkPulse = smoothstep(0.15, 1.0, 0.5 + 0.5 * sin(uTime * mix(0.7, 2.4, aRand.x) + aRand.w * 40.0)
            * (0.6 + 0.4 * sin(uTime * 0.37 + aRand.z * 17.0)));
          int k = 0;
          if (uLayerCount > 0) k = int(aRole.y * float(uLayerCount) - 0.0001);
          if (aRole.x > 0.5 && uLayerCount > 0) {
            vec4 L = uLayerPos[k];
            vec3 ax = uLayerAx[k];
            vec3 ay = uLayerAy[k];
            vec2 hs = vec2(max(length(ax), 0.001), max(length(ay), 0.001));
            float per = 2.0 * (hs.x + hs.y);
            // A spot on the layer's edge; each one creeps around it at its own pace and direction.
            float creep = (aRand.x - 0.5) * (0.012 + 0.03 * aRand.z);
            float e = fract(aRole.z + uTime * creep) * 2.0 * per;
            vec2 q; vec2 n;
            if (e < 2.0 * hs.x) { q = vec2(-hs.x + e, -hs.y); n = vec2(0.0, -1.0); }
            else if (e < 2.0 * hs.x + 2.0 * hs.y) { q = vec2(hs.x, -hs.y + e - 2.0 * hs.x); n = vec2(1.0, 0.0); }
            else if (e < 4.0 * hs.x + 2.0 * hs.y) { q = vec2(hs.x - (e - 2.0 * hs.x - 2.0 * hs.y), hs.y); n = vec2(0.0, 1.0); }
            else { q = vec2(-hs.x, hs.y - (e - 4.0 * hs.x - 2.0 * hs.y)); n = vec2(-1.0, 0.0); }
            // Right on the soft edge: most sit within a few centimetres either side of it (inside the
            // smoky feather or just outside), breathing in and out, so there is no gap to the layer.
            float spread = aRand.z * aRand.z;
            float out_ = mix(-0.035, 0.045, aRand.w) + spread * 0.06 * (n.y < 0.0 ? 1.3 : 1.0);
            out_ += sin(t * (1.6 + aRand.x * 2.0) + aRand.y * 20.0) * 0.018;
            // Some stream outward from the edge, expanding the picture into the air, and fade as they go:
            // the edge keeps flowing, like smoke made of light.
            if (aRand.z > 0.55) {
              float life = fract(uTime * mix(0.12, 0.3, aRand.x) + aRand.w * 7.0);
              out_ += life * mix(0.08, 0.3, aRand.y) * (n.y < 0.0 ? 0.7 : 1.0);
              edgeLife = 1.0 - smoothstep(0.55, 1.0, life);
              edgeLife *= smoothstep(0.0, 0.1, life);
            }
            vec2 qn = (q + n * out_) / hs;           // -1..1 across the layer
            vec3 axN = ax / hs.x;
            vec3 ayN = ay / hs.y;
            vec3 facing = normalize(cross(axN, ayN));
            vec3 wob = (axN * sin(t * 1.3 + aRand.w * 9.0) + ayN * cos(t * 1.1 + aRand.z * 7.0)) * 0.012
              + facing * ((aRand.y - 0.5) * 0.05 + sin(t * 0.9) * 0.01);
            vec3 edgePos = L.xyz + ax * qn.x + ay * qn.y + wob;
            vec3 edgeCol = uLayerCol[k * 4 + (q.y > 0.0 ? 0 : 2) + (q.x > 0.0 ? 1 : 0)];
            gatherAmt = L.w;
            pos = mix(freePos, edgePos, gatherAmt);
            col = mix(col, edgeCol, gatherAmt);

          }

          // The returning layer breaks into its own cohort. Edge gatherers start at
          // the card border; the rest arrive as a finer cloud, all settling into the
          // true depth and colours of the same final picture.
          if (uLayerCount > 0) {
            float s = smoothstep(aRand.w * 0.40, aRand.w * 0.40 + 0.60, uSettle[k]) * uArtOn;
            if (s > 0.001) {
              vec3 artCol;
              vec3 artPos = artPoint(mix(uArtRect.xy, uArtRect.zw, aArtUv), t, uPalette[int(fract(aArtUv.x * 7.3 + aArtUv.y * 3.1) * 5.999)], darkPulse, artCol);
              pos = mix(pos, artPos, s);
              col = mix(col, artCol, s);
              gatherAmt = max(gatherAmt, s);
            }
          }

          // Final formation: as the layers end, most particles fly in from all over the room and build
          // the picture in depth, each at its own moment, before the picture itself shows through.
          float formAmt = 0.0;
          float scanGlow = 0.0;
          if (uForm > 0.001 && uArtOn > 0.5 && aRand.z > 0.18) {
            // Each dot arrives at its own random moment (no rows, no sweep order), like the scan's dots.
            formAmt = smoothstep(aRand.w * 0.5, aRand.w * 0.5 + 0.5, uForm);
            vec3 artCol;
            vec3 artPos = artPoint(mix(uArtRect.xy, uArtRect.zw, aArtUv), t, uPalette[int(fract(aArtUv.x * 7.3 + aArtUv.y * 3.1) * 5.999)], darkPulse, artCol);
            // The same living shimmer as the scan: dots swirl and ripple around their place in the picture
            // while it forms, calming down as it completes.
            vec2 cuv = aArtUv - 0.5;
            float dist = length(cuv);
            float wave = sin(dist * 14.0 - uTime * 3.1 + aRand.y * 6.0);
            float swirl = uTime * 1.1 + dist * 4.5 + aRand.y * 6.2831;
            float calm = 1.0 - smoothstep(0.7, 1.0, uForm);
            vec2 jig = (vec2(cos(swirl), sin(swirl)) * (0.010 + 0.012 * sin(uTime * 1.6 + aArtUv.x * 5.0)) + wave * 0.006) * calm;
            vec3 ax = (uArtMatrix * vec4(1.0, 0.0, 0.0, 0.0)).xyz;
            vec3 ay = (uArtMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz;
            artPos += ax * jig.x * uArtSize.x + ay * jig.y * uArtSize.y;
            // A soft scan line passes over the picture as it forms, lighting the dots it crosses.
            float scanY = fract(uTime * 0.32);
            float dy = aArtUv.y - scanY;
            scanGlow = exp(-dy * dy * 900.0) * calm * formAmt;
            pos = mix(pos, artPos, formAmt);
            col = mix(col, artCol, formAmt) * (1.0 + scanGlow * 0.9);
            gatherAmt = max(gatherAmt, formAmt);
          }

          vec4 mv = viewMatrix * vec4(pos, 1.0);
          float depth = -mv.z;
          gl_Position = projectionMatrix * mv;
          // Close to the camera a particle opens into a soft bokeh disc.
          // Only about one in six opens up; the rest step aside near the lens, so the view never fogs over.
          float bokehOne = step(0.83, fract(aRand.y * 7.31 + aRand.z));
          float near = smoothstep(1.7, 0.4, depth) * bokehOne;
          // Particles building the picture are finer and denser, like grains of light.
          float worldSize = mix(0.010, 0.032, aRand.z * aRand.z) * (1.0 + gatherAmt * 0.5) * mix(1.0, 0.7, formAmt);
          float px = worldSize * uViewH * projectionMatrix[1][1] * 0.5 / max(depth, 0.05);
          px *= 1.0 + near * 6.0;
          gl_PointSize = clamp(px, 1.0, uMaxPoint);
          vBokeh = near;
          float twinkle = 0.7 + 0.3 * sin(uTime * (1.0 + aRand.x * 2.5) + aRand.y * 30.0);
          float tooClose = bokehOne > 0.5 ? smoothstep(0.15, 0.4, depth) : smoothstep(0.3, 0.8, depth);
          float freeDim = mix(0.8, 1.0, gatherAmt); // drifting ones are quieter than the gathered ones
          // Outward-streaming edge dots fade as they leave (only while on the edge, not once settled into the picture).
          float flowFade = mix(1.0, edgeLife, clamp(gatherAmt - formAmt, 0.0, 1.0));
          // Many particles round the picture and along the layers' flight path (picture to viewer); past those
          // surroundings they thin out to only a few. Each free dot has its own threshold, so crossing out
          // of the busy area it fades away softly (no edge line), and gathered/forming dots always stay.
          vec3 toCam = cameraPosition - uCenter;
          float along = clamp(dot(pos - uCenter, toCam) / max(dot(toCam, toCam), 1e-4), 0.0, 1.0);
          vec3 offPath = (pos - (uCenter + toCam * along)) * vec3(0.75, 1.0, 1.0);
          float density = mix(1.0, 0.07, smoothstep(1.5, 3.8, length(offPath)));
          float keepHash = fract(aRand.z * 91.7 + aRand.w * 13.13 + aRand.x * 5.3);
          float thin = mix(smoothstep(keepHash, keepHash + 0.06, density), 1.0, gatherAmt);
          vAlpha = uAmount * wrapFade * twinkle * tooClose * freeDim * flowFade * thin * mix(1.0, 0.2, near) * step(0.0, depth);
          vColor = col;
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        varying float vAlpha;
        varying float vBokeh;
        void main() {
          vec2 c = gl_PointCoord * 2.0 - 1.0;
          float r = length(c);
          if (r > 1.0 || vAlpha < 0.002) discard;
          // A crisp bright point with a short glow: clear, not blurry.
          float spark = exp(-r * r * 10.0) * 0.8 + smoothstep(0.28, 0.0, r) * 0.9;
          // Bokeh: an even disc with a slightly brighter rim and a soft edge, like an out-of-focus light.
          float disc = smoothstep(1.0, 0.82, r) * (0.55 + 0.45 * smoothstep(0.55, 0.92, r));
          float shape = mix(spark, disc, vBokeh);
          // A brighter heart in the particle's own colour (no added tint), so each keeps its palette colour.
          vec3 col = vColor * (1.2 + 0.5 * (1.0 - vBokeh) * smoothstep(0.35, 0.0, r));
          gl_FragColor = vec4(col, shape * vAlpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 60;
  }

  /** Room box the particles drift in (scene units). */
  setBox(min: THREE.Vector3, max: THREE.Vector3, center?: THREE.Vector3): void {
    (this.material.uniforms.uBoxMin!.value as THREE.Vector3).copy(min);
    (this.material.uniforms.uBoxMax!.value as THREE.Vector3).copy(max);
    const c = this.material.uniforms.uCenter!.value as THREE.Vector3;
    if (center) c.copy(center); else c.copy(min).add(max).multiplyScalar(0.5);
  }

  /** The picture the particles settle onto. */
  setArt(texture: THREE.Texture | null, matrixWorld: THREE.Matrix4, width: number, height: number, rect?: THREE.Vector4): void {
    const u = this.material.uniforms;
    u.uArt!.value = texture;
    u.uArtOn!.value = texture ? 1 : 0;
    (u.uArtMatrix!.value as THREE.Matrix4).copy(matrixWorld);
    (u.uArtSize!.value as THREE.Vector2).set(width, height);
    if (rect) (u.uArtRect!.value as THREE.Vector4).copy(rect);
  }

  get depthTexture(): THREE.Texture | null { return this.material.uniforms.uDepth!.value as THREE.Texture | null; }

  /** Depth of the picture (from the depth model), or null to guess it from brightness. */
  setDepth(texture: THREE.Texture | null): void {
    this.material.uniforms.uDepth!.value = texture;
    this.material.uniforms.uDepthOn!.value = texture ? 1 : 0;
  }

  /** 0..1: how far the final formation of the picture has come. */
  setFormation(amount: number): void { this.material.uniforms.uForm!.value = amount; }

  /** Free-drifting particle colours: the picture's palette mixed with the layer playing now. */
  setPalette(colors: readonly THREE.Color[]): void {
    const pal = this.material.uniforms.uPalette!.value as THREE.Color[];
    if (!colors.length) return;
    pal.forEach((c, i) => c.copy(colors[i % colors.length]!));
  }

  update(dt: number, time: number, amount: number, frames: readonly LayerFrame[], viewHeight: number, maxPoint: number): void {
    const u = this.material.uniforms;
    u.uTime!.value = time;
    u.uAmount!.value = amount;
    u.uViewH!.value = viewHeight;
    u.uMaxPoint!.value = maxPoint;
    this.points.visible = amount > 0.004;
    const n = Math.min(PARTICLE_LAYERS, frames.length);
    u.uLayerCount!.value = n;
    const pos = u.uLayerPos!.value as THREE.Vector4[];
    const axX = u.uLayerAx!.value as THREE.Vector3[];
    const axY = u.uLayerAy!.value as THREE.Vector3[];
    const col = u.uLayerCol!.value as THREE.Color[];
    const settle = u.uSettle!.value as number[];
    for (let k = 0; k < PARTICLE_LAYERS; k++) {
      const f = frames[k];
      if (!f || k >= n) { pos[k]!.w = 0; this.settle[k] = Math.max(0, this.settle[k]! - dt * 0.4); settle[k] = this.settle[k]!; continue; }
      pos[k]!.set(f.position.x, f.position.y, f.position.z, f.strength);
      axX[k]!.copy(f.axisX);
      axY[k]!.copy(f.axisY);
      for (let q = 0; q < 4; q++) col[k * 4 + q]!.copy(f.quad[q] ?? f.color);
      // The card starts dissolving into its cohort shortly after it crosses the third layer,
      // then the particles settle into the final frame instead of leaving a fading rectangle.
      const target = THREE.MathUtils.smoothstep(f.progress, 0.58, 0.84) * f.visibility;
      this.settle[k] = target >= this.settle[k]! ? target : Math.max(target, this.settle[k]! - dt * 0.33);
      settle[k] = this.settle[k]!;
    }
  }

  dispose(): void {
    (this.material.uniforms.uDepth!.value as THREE.Texture | null)?.dispose();
    this.points.geometry.dispose();
    this.material.dispose();
  }
}
