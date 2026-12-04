import * as THREE from 'three';
import type { RoomDecor } from '../../../content/gallerySettings';
import { DECOR_ROOM, decorPose } from '../../../content/roomDecor';

/** Width (scene units) of a decoration at size 1. */
const BASE = 1.0;
const FRAME_FINISH: Record<RoomDecor['frame'], { color: number; roughness: number; metalness: number }> = {
  black: { color: 0x17151a, roughness: 0.5, metalness: 0.1 },
  wood: { color: 0x5a3a22, roughness: 0.62, metalness: 0.05 },
  gold: { color: 0xb38a3e, roughness: 0.32, metalness: 0.85 },
  white: { color: 0xe9e4da, roughness: 0.7, metalness: 0.02 },
};
const FONT: Record<RoomDecor['font'], string> = {
  serif: 'Georgia, "Times New Roman", serif',
  sans: '"Segoe UI", system-ui, -apple-system, sans-serif',
  script: '"Wall Handwriting", "Segoe Script", cursive',
};

/**
 * The creator's room decoration: framed pictures, borderless cut-outs, wall text and simple objects.
 * Lives in the 3D scene (not the DOM), so the same items show in Hand view, Camera view and a later VR view.
 * Rebuilt only when the decoration or its pictures change, never every frame.
 */
export class RoomDecorLayer {
  readonly group = new THREE.Group();
  private images: HTMLImageElement[] = [];
  private items: RoomDecor[] = [];
  private textures = new Map<HTMLImageElement, THREE.Texture>();
  private disposables: Array<{ dispose: () => void }> = [];
  private glows: THREE.Material[] = [];
  private disposed = false;

  constructor(private readonly anisotropy = 4, private readonly maxTexture = 2048) {
    this.group.name = 'room-decor';
  }

  setImages(images: HTMLImageElement[]) {
    if (this.disposed) return;
    // Drop textures of pictures no longer used.
    for (const [image, texture] of this.textures) if (!images.includes(image)) { texture.dispose(); this.textures.delete(image); }
    this.images = [...images];
    this.rebuild();
  }

  setDecor(items: readonly RoomDecor[]) {
    if (this.disposed) return;
    if (JSON.stringify(items) === JSON.stringify(this.items)) return;
    this.items = items.map((item) => ({ ...item }));
    this.rebuild();
  }

  /** How bright the self-lit parts (lamp glow, neon) are: they stay lit when the room dims. */
  setGlow(strength: number) {
    for (const material of this.glows) material.opacity = THREE.MathUtils.clamp(strength, 0, 1);
  }

  get count() { return this.group.children.length; }

  private texture(image: HTMLImageElement) {
    let texture = this.textures.get(image);
    if (!texture) {
      // Big photos are scaled down once, so a phone or tablet never holds a huge texture in GPU memory.
      const longest = Math.max(image.naturalWidth, image.naturalHeight);
      let source: HTMLImageElement | HTMLCanvasElement = image;
      if (longest > this.maxTexture) {
        const k = this.maxTexture / longest;
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.naturalWidth * k));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * k));
        canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height);
        source = canvas;
      }
      texture = new THREE.Texture(source);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = this.anisotropy;
      texture.needsUpdate = true;
      this.textures.set(image, texture);
    }
    return texture;
  }

  private own<T extends { dispose: () => void }>(thing: T): T { this.disposables.push(thing); return thing; }

  private clear() {
    for (const thing of this.disposables.splice(0)) thing.dispose();
    this.glows = [];
    this.group.clear();
  }

  private rebuild() {
    this.clear();
    this.items.forEach((item, index) => {
      if (!item.visible) return;
      const node = this.build(item);
      if (!node) return;
      RoomDecorLayer.pose(node, item);
      node.name = `room-decor-${index}-${item.kind}`;
      node.userData.decorIndex = index;
      this.group.add(node);
    });
  }

  private static pose(node: THREE.Object3D, item: RoomDecor) {
    const pose = decorPose(item);
    node.position.set(pose.x, item.kind === 'plant' ? DECOR_ROOM.floorY : pose.y, pose.z);
    node.rotation.set(0, pose.rotY, 0);
    // Turning happens in the wall's plane, like rotating a frame on its nail; a plant turns on the floor.
    if (item.kind !== 'plant') node.rotateZ(THREE.MathUtils.degToRad(-item.rotation));
    else node.rotateY(THREE.MathUtils.degToRad(item.rotation));
    node.scale.setScalar(item.size);
  }

  /** Move one item while it is being dragged, without rebuilding anything. */
  place(index: number, item: RoomDecor) {
    const node = this.group.children.find((child) => child.userData.decorIndex === index);
    if (node) RoomDecorLayer.pose(node, item);
  }

  /** The decoration under the pointer, if any. */
  pick(raycaster: THREE.Raycaster): number | null {
    if (!this.group.visible) return null;
    const hit = raycaster.intersectObjects(this.group.children, true)[0];
    let node: THREE.Object3D | null = hit?.object ?? null;
    while (node && node.userData.decorIndex === undefined) node = node.parent;
    return node ? node.userData.decorIndex as number : null;
  }

  /** Blend modes like a photo editor, made with GPU blending (premultiplied, so see-through parts stay clean). */
  private static blend(material: THREE.Material, item: RoomDecor) {
    material.opacity = item.opacity;
    material.transparent = material.transparent || item.opacity < 1 || item.blend !== 'normal';
    if (item.blend === 'normal') return;
    material.premultipliedAlpha = true;
    material.depthWrite = false;
    if (item.blend === 'glow') { material.blending = THREE.AdditiveBlending; return; }
    material.blending = THREE.CustomBlending;
    material.blendEquation = THREE.AddEquation;
    if (item.blend === 'multiply') {
      // result = wall × picture where it is opaque, the wall where it is see-through.
      material.blendSrc = THREE.DstColorFactor; material.blendDst = THREE.OneMinusSrcAlphaFactor;
    } else {
      // Screen: result = picture + wall × (1 − picture), always lighter.
      material.blendSrc = THREE.OneFactor; material.blendDst = THREE.OneMinusSrcColorFactor;
    }
    material.blendSrcAlpha = THREE.ZeroFactor; material.blendDstAlpha = THREE.OneFactor;
  }

  private build(item: RoomDecor): THREE.Object3D | null {
    switch (item.kind) {
      case 'frame': case 'cutout': {
        const image = item.image === undefined ? undefined : this.images[item.image];
        if (!image?.naturalWidth) return null;
        return item.kind === 'frame' ? this.framed(image, item) : this.cutout(image, item);
      }
      case 'text': return item.text.trim() ? this.text(item) : null;
      case 'plant': return this.plant(item);
      case 'lamp': return this.lamp(item);
      case 'shelf': return this.shelf(item);
      case 'neon': return this.neon(item);
    }
  }

  private picturePlane(image: HTMLImageElement, transparent: boolean, item: RoomDecor) {
    const aspect = image.naturalWidth / Math.max(1, image.naturalHeight);
    const w = aspect >= 1 ? BASE : BASE * aspect;
    const h = aspect >= 1 ? BASE / aspect : BASE;
    const material = this.own(new THREE.MeshStandardMaterial({
      map: this.texture(image), roughness: 0.85, metalness: 0,
      transparent, alphaTest: transparent ? 0.04 : 0, depthWrite: !transparent,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    }));
    RoomDecorLayer.blend(material, item);
    const mesh = new THREE.Mesh(this.own(new THREE.PlaneGeometry(w, h)), material);
    return { mesh, w, h };
  }

  private framed(image: HTMLImageElement, item: RoomDecor) {
    const group = new THREE.Group();
    const { mesh, w, h } = this.picturePlane(image, false, item);
    const finish = FRAME_FINISH[item.frame];
    const frameMat = this.own(new THREE.MeshStandardMaterial(finish));
    const matMat = this.own(new THREE.MeshStandardMaterial({ color: 0xf1ede6, roughness: 0.95 }));
    const mat = 0.07; const bar = 0.05; const depth = 0.05;
    const matPlane = new THREE.Mesh(this.own(new THREE.PlaneGeometry(w + mat * 2, h + mat * 2)), matMat);
    matPlane.position.z = 0.012;
    mesh.position.z = 0.016;
    group.add(matPlane, mesh);
    const W = w + mat * 2; const H = h + mat * 2;
    const horiz = this.own(new THREE.BoxGeometry(W + bar * 2, bar, depth));
    const vert = this.own(new THREE.BoxGeometry(bar, H, depth));
    for (const [geo, x, y] of [[horiz, 0, H / 2 + bar / 2], [horiz, 0, -H / 2 - bar / 2], [vert, W / 2 + bar / 2, 0], [vert, -W / 2 - bar / 2, 0]] as const) {
      const piece = new THREE.Mesh(geo, frameMat);
      piece.position.set(x, y, depth / 2);
      piece.castShadow = true;
      group.add(piece);
    }
    return group;
  }

  /** A transparent PNG straight on the wall: no frame, no border. */
  private cutout(image: HTMLImageElement, item: RoomDecor) {
    const { mesh } = this.picturePlane(image, true, item);
    mesh.position.z = 0.004;
    return mesh;
  }

  private text(item: RoomDecor) {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const size = 120;
    const font = `${item.font === 'sans' ? 700 : 500} ${size}px ${FONT[item.font]}`;
    ctx.font = font;
    const lines = item.text.trim().split(/\n+/).slice(0, 4);
    const width = Math.max(...lines.map((line) => ctx.measureText(line).width), size);
    canvas.width = Math.min(2048, Math.ceil(width + size));
    canvas.height = Math.ceil(lines.length * size * 1.25 + size * 0.6);
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = item.color;
    ctx.shadowColor = 'rgba(0,0,0,0.28)';
    ctx.shadowBlur = 6;
    lines.forEach((line, i) => ctx.fillText(line, canvas.width / 2, size * 0.3 + size * 1.25 * (i + 0.5)));
    const texture = this.own(new THREE.CanvasTexture(canvas));
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = this.anisotropy;
    const aspect = canvas.width / canvas.height;
    const material = this.own(new THREE.MeshStandardMaterial({
      map: texture, transparent: true, depthWrite: false, roughness: 1,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    }));
    RoomDecorLayer.blend(material, item);
    const h = 0.5 * Math.min(1, 2.4 / aspect) * Math.min(lines.length, 2);
    const mesh = new THREE.Mesh(this.own(new THREE.PlaneGeometry(h * aspect, h)), material);
    mesh.position.z = 0.004;
    // Repaint once the handwriting font arrives, if this is still the live decoration.
    if (item.font === 'script' && !document.fonts.check(`500 40px "Wall Handwriting"`)) {
      void document.fonts.load('500 100px "Wall Handwriting"').then(() => { if (!this.disposed) this.rebuild(); }).catch(() => undefined);
    }
    return mesh;
  }

  private plant(item: RoomDecor) {
    const group = new THREE.Group();
    const pot = new THREE.Mesh(this.own(new THREE.CylinderGeometry(0.2, 0.15, 0.38, 24)),
      this.own(new THREE.MeshStandardMaterial({ color: 0x2b2826, roughness: 0.75 })));
    pot.position.y = 0.19;
    pot.castShadow = true;
    group.add(pot);
    const leafMat = this.own(new THREE.MeshStandardMaterial({ color: new THREE.Color(item.color).lerp(new THREE.Color(0x3f6b3a), 0.85), roughness: 0.7, side: THREE.DoubleSide }));
    const leafGeo = this.own(new THREE.SphereGeometry(0.5, 12, 8));
    leafGeo.scale(0.22, 1, 0.06);
    for (let i = 0; i < 9; i++) {
      const leaf = new THREE.Mesh(leafGeo, leafMat);
      const a = (i / 9) * Math.PI * 2;
      const tilt = 0.25 + (i % 3) * 0.17;
      leaf.position.set(Math.sin(a) * 0.08, 0.6 + (i % 3) * 0.12, Math.cos(a) * 0.08);
      leaf.rotation.set(Math.cos(a) * tilt, a, Math.sin(a) * tilt);
      leaf.castShadow = true;
      group.add(leaf);
    }
    return group;
  }

  private glowMaterial(color: string) {
    const material = this.own(new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 1, toneMapped: false }));
    this.glows.push(material);
    return material;
  }

  private lamp(item: RoomDecor) {
    const group = new THREE.Group();
    const metal = this.own(new THREE.MeshStandardMaterial({ color: 0x1c1d22, roughness: 0.35, metalness: 0.8 }));
    const plate = new THREE.Mesh(this.own(new THREE.CylinderGeometry(0.07, 0.07, 0.03, 20)), metal);
    plate.rotation.x = Math.PI / 2;
    plate.position.z = 0.015;
    const arm = new THREE.Mesh(this.own(new THREE.CylinderGeometry(0.015, 0.015, 0.22, 10)), metal);
    arm.rotation.x = Math.PI / 2;
    arm.position.z = 0.12;
    const shade = new THREE.Mesh(this.own(new THREE.CylinderGeometry(0.09, 0.16, 0.2, 24, 1, true)),
      this.own(new THREE.MeshStandardMaterial({ color: 0xe8dcc4, roughness: 0.9, side: THREE.DoubleSide })));
    shade.position.set(0, 0.04, 0.24);
    const bulb = new THREE.Mesh(this.own(new THREE.SphereGeometry(0.05, 14, 10)), this.glowMaterial(item.color));
    bulb.position.set(0, -0.02, 0.24);
    group.add(plate, arm, shade, bulb);
    return group;
  }

  private shelf(item: RoomDecor) {
    const group = new THREE.Group();
    const wood = this.own(new THREE.MeshStandardMaterial({ color: FRAME_FINISH[item.frame].color, roughness: 0.6, metalness: FRAME_FINISH[item.frame].metalness }));
    const board = new THREE.Mesh(this.own(new THREE.BoxGeometry(1.1, 0.04, 0.22)), wood);
    board.position.z = 0.11;
    board.castShadow = true;
    group.add(board);
    // Two small objects so it never looks empty.
    const vase = new THREE.Mesh(this.own(new THREE.CylinderGeometry(0.05, 0.07, 0.22, 18)),
      this.own(new THREE.MeshStandardMaterial({ color: item.color, roughness: 0.4 })));
    vase.position.set(-0.3, 0.13, 0.11);
    const books = new THREE.Mesh(this.own(new THREE.BoxGeometry(0.22, 0.17, 0.15)),
      this.own(new THREE.MeshStandardMaterial({ color: 0x3a3440, roughness: 0.8 })));
    books.position.set(0.28, 0.105, 0.1);
    group.add(vase, books);
    return group;
  }

  private neon(item: RoomDecor) {
    const ring = new THREE.Mesh(this.own(new THREE.TorusGeometry(0.42, 0.018, 12, 96)), this.glowMaterial(item.color));
    ring.position.z = 0.03;
    const halo = new THREE.Mesh(this.own(new THREE.RingGeometry(0.34, 0.52, 96)), this.own(new THREE.MeshBasicMaterial({
      color: item.color, transparent: true, opacity: 0.16, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending,
    })));
    halo.position.z = 0.01;
    const group = new THREE.Group();
    group.add(halo, ring);
    return group;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.clear();
    for (const texture of this.textures.values()) texture.dispose();
    this.textures.clear();
    this.group.removeFromParent();
  }
}
