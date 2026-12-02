import * as THREE from 'three';
import { inkField } from './ink';

/** A video element set up the way phones need it for inline, texture-backed playback. */
export function createVideoElement(src: string | null, opts: { loop?: boolean; muted?: boolean } = {}): HTMLVideoElement {
  const v = document.createElement('video');
  v.setAttribute('playsinline', '');
  v.setAttribute('webkit-playsinline', '');
  v.playsInline = true;
  v.crossOrigin = 'anonymous';
  v.loop = opts.loop ?? true;
  v.muted = opts.muted ?? true;
  if (v.muted) v.setAttribute('muted', '');
  v.preload = 'auto';
  if (src) v.src = src;
  return v;
}

/** Keep media elements attached but invisible: some mobile browsers stop decoding detached videos. */
export function parkInDom(el: HTMLMediaElement) {
  let park = document.getElementById('media-park');
  if (!park) {
    park = document.createElement('div');
    park.id = 'media-park';
    park.setAttribute('aria-hidden', 'true');
    park.style.cssText =
      'position:fixed;left:0;top:0;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none;z-index:-1';
    document.body.appendChild(park);
  }
  if (el.parentElement !== park) park.appendChild(el);
}

export function releaseVideo(v: HTMLVideoElement) {
  v.pause();
  v.removeAttribute('src');
  v.load();
  v.remove();
}

/** play() that never throws; resolves to whether playback actually started. */
export async function safePlay(v: HTMLMediaElement): Promise<boolean> {
  try {
    await v.play();
    return true;
  } catch {
    return false;
  }
}

const packedVertex = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const packedFragment = /* glsl */ `
uniform sampler2D map;
uniform float opacity;
varying vec2 vUv;

// Video textures reach custom shaders still sRGB-encoded (three.js decodes them
// only inside its built-in materials), so convert to linear before lighting.
vec3 videoToLinear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}

void main() {
  vec3 colour = videoToLinear(texture2D(map, vec2(vUv.x * 0.5, vUv.y)).rgb);
  float alpha = texture2D(map, vec2(0.5 + vUv.x * 0.5, vUv.y)).r;
  gl_FragColor = vec4(colour, alpha * opacity);
  #include <colorspace_fragment>
}`;

const reliefVertex = /* glsl */ `
uniform sampler2D uDepth;
uniform float uAmount;
varying vec2 vUv;
void main() {
  vUv = uv;
  float d = texture2D(uDepth, uv).r;
  vec3 p = position + vec3(0.0, 0.0, d * uAmount);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`;

const reliefFragment = /* glsl */ `
uniform sampler2D map;
uniform float opacity;
varying vec2 vUv;
vec3 videoToLinear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}
void main() {
  gl_FragColor = vec4(videoToLinear(texture2D(map, vUv).rgb), opacity);
  #include <colorspace_fragment>
}`;

const inkFragment = /* glsl */ `
uniform sampler2D map;
uniform float opacity;
uniform float uInkStyle;
uniform float uInkProgress;
uniform float uInkTime;
varying vec2 vUv;
${inkField}
vec3 videoToLinear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}
void main() {
  float coverage = inkCoverage(vUv, uInkStyle, uInkProgress, uInkTime);
  if (coverage < 0.01) discard;
  vec3 colour = videoToLinear(texture2D(map, vUv).rgb);
  float d = inkDistance(vUv, uInkStyle, uInkTime);
  float rim = smoothstep(-0.06, -0.015, d);
  float sheen = pow(inkNoise(vUv * vec2(36.0, 9.0)), 8.0) * rim;
  colour = colour * (1.0 - rim * 0.32) + sheen * vec3(0.12, 0.14, 0.17);
  gl_FragColor = vec4(colour, coverage * opacity);
  #include <colorspace_fragment>
}`;

type PlaneMaterial = THREE.MeshBasicMaterial | THREE.ShaderMaterial;

/**
 * A flat image or video in the scene. 1 unit wide; height follows the media's
 * own shape once it is known. Hidden until it has pixels, so nothing flashes black.
 */
export class MediaPlane {
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, PlaneMaterial>;
  readonly video: HTMLVideoElement | null;
  /** Height / width of the media. */
  aspect = 1;
  private texture: THREE.Texture | null = null;
  private loaded = false;
  private failed = false;
  private disposed = false;
  private baseOpacity = 1;
  private ownsVideo: boolean;
  private fixedAspect: number | null;
  private ink = false;
  readonly ready: Promise<void>;

  constructor(opts: {
    kind: 'image' | 'video';
    src?: string;
    video?: HTMLVideoElement;
    alphaPacked?: boolean;
    transparent?: boolean;
    /** Use this height/width instead of the media's own (the main video fills the poster). */
    fixedAspect?: number;
  }) {
    const packed = !!opts.alphaPacked && opts.kind === 'video';
    const material: PlaneMaterial = packed
      ? new THREE.ShaderMaterial({
          uniforms: { map: { value: null }, opacity: { value: 1 } },
          vertexShader: packedVertex,
          fragmentShader: packedFragment,
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
        })
      : new THREE.MeshBasicMaterial({
          transparent: opts.transparent ?? true,
          depthWrite: !(opts.transparent ?? true),
          side: THREE.DoubleSide,
          toneMapped: false,
        });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
    this.mesh.visible = false;
    this.fixedAspect = opts.fixedAspect ?? null;
    if (this.fixedAspect) this.setAspect(this.fixedAspect);
    this.ownsVideo = opts.kind === 'video' && !opts.video;

    if (opts.kind === 'video') {
      const v = opts.video ?? createVideoElement(opts.src ?? null, { loop: true, muted: true });
      this.video = v;
      if (this.ownsVideo) parkInDom(v);
      const tex = new THREE.VideoTexture(v);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.minFilter = THREE.LinearFilter;
      tex.generateMipmaps = false;
      this.setTexture(tex);
      this.ready = new Promise((resolve) => {
        const onMeta = () => {
          if (v.videoWidth > 0 && !this.fixedAspect) {
            const w = packed ? v.videoWidth / 2 : v.videoWidth;
            this.aspect = v.videoHeight / w;
            this.applyScale();
          }
          this.loaded = true;
          resolve();
        };
        if (v.readyState >= 1) onMeta();
        else {
          v.addEventListener('loadedmetadata', onMeta, { once: true });
          v.addEventListener(
            'error',
            () => {
              this.failed = true;
              resolve();
            },
            { once: true },
          );
        }
      });
    } else {
      this.video = null;
      this.ready = new THREE.TextureLoader()
        .loadAsync(opts.src ?? '')
        .then((tex) => {
          if (this.disposed) {
            tex.dispose();
            return;
          }
          tex.colorSpace = THREE.SRGBColorSpace;
          const img = tex.image as { width: number; height: number };
          if (img.width > 0 && !this.fixedAspect) this.aspect = img.height / img.width;
          this.setTexture(tex);
          this.applyScale();
          this.loaded = true;
        })
        .catch(() => {
          this.failed = true;
        });
    }
  }

  private setTexture(tex: THREE.Texture) {
    this.texture = tex;
    const m = this.mesh.material;
    if (m instanceof THREE.ShaderMaterial) m.uniforms.map!.value = tex;
    else {
      m.map = tex;
      m.needsUpdate = true;
    }
  }

  private setAspect(aspect: number) {
    this.aspect = aspect;
    this.applyScale();
  }

  private segments = 1;

  private applyScale() {
    this.mesh.geometry.dispose();
    const sx = this.segments;
    const sy = Math.max(1, Math.round(this.segments * this.aspect));
    this.mesh.geometry = new THREE.PlaneGeometry(1, this.aspect, sx, sy);
  }

  /**
   * Turn this (video) plane into real 3D relief: each point is pushed towards
   * the viewer by the depth map (white = near), so the subject bulges out of the
   * poster and shifts with the viewing angle.
   */
  enableRelief(depth: THREE.Texture, amount: number, segments = 96) {
    if (!this.texture) return;
    this.segments = segments;
    if (this.ink && this.mesh.material instanceof THREE.ShaderMaterial) {
      this.mesh.material.uniforms.uDepth!.value = depth;
      this.mesh.material.uniforms.uAmount!.value = amount;
      this.applyScale();
      return;
    }
    const old = this.mesh.material;
    this.mesh.material = new THREE.ShaderMaterial({
      uniforms: {
        map: { value: this.texture },
        uDepth: { value: depth },
        uAmount: { value: amount },
        opacity: { value: this.baseOpacity },
      },
      vertexShader: reliefVertex,
      fragmentShader: reliefFragment,
      side: THREE.DoubleSide,
    });
    old.dispose();
    this.applyScale();
  }

  /** Irregular video boundary; depth relief can still be applied after its map loads. */
  enableInk(style: 'ink' | 'brush') {
    if (!this.texture || !this.video) return;
    this.ink = true;
    const old = this.mesh.material;
    this.mesh.material = new THREE.ShaderMaterial({
      uniforms: {
        map: { value: this.texture }, opacity: { value: this.baseOpacity },
        uDepth: { value: this.texture }, uAmount: { value: 0 },
        uInkStyle: { value: style === 'brush' ? 2 : 1 },
        uInkProgress: { value: 1 }, uInkTime: { value: 0 },
      },
      vertexShader: reliefVertex,
      fragmentShader: inkFragment,
      transparent: true,
      depthWrite: true,
      side: THREE.DoubleSide,
    });
    old.dispose();
  }

  setInkState(progress: number, time: number) {
    if (!this.ink || !(this.mesh.material instanceof THREE.ShaderMaterial)) return;
    this.mesh.material.uniforms.uInkProgress!.value = progress;
    this.mesh.material.uniforms.uInkTime!.value = time;
  }

  setOpacity(o: number) {
    this.baseOpacity = o;
    const m = this.mesh.material;
    if (m instanceof THREE.ShaderMaterial) m.uniforms.opacity!.value = o;
    else m.opacity = o;
  }

  /** The texture being shown (the paint effect samples the poster video from it). */
  get map(): THREE.Texture | null {
    return this.texture;
  }

  get opacity() {
    return this.baseOpacity;
  }

  get hasFailed() {
    return this.failed;
  }

  /** True when there are pixels to show. */
  hasFrame(): boolean {
    if (this.failed || !this.loaded) return false;
    if (this.video) {
      if (this.video.readyState < 2 || !this.texture) return false;
      // A paused video may never report a new frame, so its texture would stay
      // empty and draw black over the print. Upload the current frame now and
      // only show the surface once the GPU actually has the picture.
      if (this.texture.version === 0) {
        this.texture.needsUpdate = true;
        return false;
      }
      return true;
    }
    return true;
  }

  dispose() {
    this.disposed = true;
    this.texture?.dispose();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.mesh.removeFromParent();
    if (this.video && this.ownsVideo) releaseVideo(this.video);
  }
}
