import * as THREE from 'three';
import type { RoomDecor } from '../../../content/gallerySettings';
import { DECOR_MAT, DECOR_ROOM, decorFrameBar, decorPose } from '../../../content/roomDecor';

/** Width (scene units) of a decoration at size 1. */
const BASE = 1.0;
const FRAME_FINISH: Record<Exclude<RoomDecor['frame'], 'colour'>, { color: number; roughness: number; metalness: number }> = {
  black: { color: 0x17151a, roughness: 0.5, metalness: 0.1 },
  wood: { color: 0x8a5a33, roughness: 0.62, metalness: 0.05 },
  walnut: { color: 0x3e2618, roughness: 0.55, metalness: 0.05 },
  gold: { color: 0xb38a3e, roughness: 0.32, metalness: 0.85 },
  silver: { color: 0xb9bcc2, roughness: 0.28, metalness: 0.9 },
  white: { color: 0xe9e4da, roughness: 0.7, metalness: 0.02 },
};
const finishOf = (item: Pick<RoomDecor, 'frame' | 'color'>) => (item.frame === 'colour'
  ? { color: new THREE.Color(item.color).getHex(), roughness: 0.55, metalness: 0.05 } : FRAME_FINISH[item.frame]);
const MAT_COLOUR: Record<Exclude<RoomDecor['mat'], 'none'>, number> = { white: 0xf1ede6, cream: 0xe8dcc2, black: 0x1b1a1d };
const SELECT_COLOUR = 0x9f7aea;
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

  private selected: number | null = null;
  private shadowTex: THREE.Texture | null = null;

  constructor(private readonly anisotropy = 4, private readonly maxTexture = 2048, private readonly lowTier = false) {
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

  /** Creator only: outline the item being edited, with a corner handle to resize it with one finger or the mouse. */
  setSelected(index: number | null) {
    if (this.disposed || index === this.selected) return;
    this.selected = index;
    this.rebuild();
  }

  private outline(node: THREE.Object3D) {
    // Measure the item in its own space (unposed), so the outline hugs it whatever its wall, size or turn.
    const box = new THREE.Box3();
    node.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(node.matrixWorld).invert();
    node.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh || !mesh.geometry || mesh.userData.skipBounds) return;
      mesh.geometry.computeBoundingBox();
      const b = mesh.geometry.boundingBox!.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, mesh.matrixWorld));
      box.union(b);
    });
    if (box.isEmpty()) return;
    const pad = 0.04;
    const x0 = box.min.x - pad; const x1 = box.max.x + pad; const y0 = box.min.y - pad; const y1 = box.max.y + pad;
    const z = box.max.z + 0.01;
    const lineMat = this.own(new THREE.LineBasicMaterial({ color: SELECT_COLOUR, transparent: true, opacity: 0.95, depthTest: false, toneMapped: false }));
    const geo = this.own(new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(x0, y0, z), new THREE.Vector3(x1, y0, z), new THREE.Vector3(x1, y1, z), new THREE.Vector3(x0, y1, z), new THREE.Vector3(x0, y0, z),
    ]));
    const line = new THREE.Line(geo, lineMat);
    line.renderOrder = 999;
    line.raycast = () => undefined; // the outline itself is never picked
    line.userData.skipBounds = true;
    const handle = new THREE.Mesh(this.own(new THREE.CircleGeometry(0.075, 24)),
      this.own(new THREE.MeshBasicMaterial({ color: SELECT_COLOUR, depthTest: false, toneMapped: false, transparent: true })));
    handle.position.set(x1, y0, z);
    handle.renderOrder = 1000;
    handle.userData.decorHandle = true;
    handle.userData.skipBounds = true;
    // Keeps its size on screen-ish: shrinks a little as the item grows, so it never covers a small item.
    handle.scale.setScalar(1 / Math.sqrt(Math.max(0.2, node.scale.x)));
    node.add(line, handle);
  }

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
      if (index === this.selected) this.outline(node);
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
    if (node) {
      RoomDecorLayer.pose(node, item);
      const handle = node.children.find((child) => child.userData.decorHandle);
      handle?.scale.setScalar(1 / Math.sqrt(Math.max(0.2, item.size)));
    }
  }

  /** True when the pointer is on the selected item's resize handle. */
  pickHandle(raycaster: THREE.Raycaster): boolean {
    if (!this.group.visible || this.selected === null) return false;
    const node = this.group.children.find((child) => child.userData.decorIndex === this.selected);
    const handle = node?.children.find((child) => child.userData.decorHandle);
    return !!handle && raycaster.intersectObject(handle, false).length > 0;
  }

  /** An item's real extent in the room (frame, mat and letters; not its soft shadow or the outline). */
  bounds(index: number): THREE.Box3 | null {
    const node = this.group.children.find((child) => child.userData.decorIndex === index);
    if (!node) return null;
    node.updateMatrixWorld(true);
    const box = new THREE.Box3();
    node.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh || !mesh.geometry || mesh.userData.skipBounds) return;
      mesh.geometry.computeBoundingBox();
      box.union(mesh.geometry.boundingBox!.clone().applyMatrix4(mesh.matrixWorld));
    });
    return box.isEmpty() ? null : box;
  }

  /** World position of an item's centre (for resizing from its handle). */
  centreOf(index: number): THREE.Vector3 | null {
    const node = this.group.children.find((child) => child.userData.decorIndex === index);
    return node ? node.getWorldPosition(new THREE.Vector3()) : null;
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

  /** A soft, blurred shadow (shared), laid on the wall behind frames so they stand off it. */
  private shadowTexture() {
    if (!this.shadowTex) {
      const c = document.createElement('canvas'); c.width = 128; c.height = 128;
      const g = c.getContext('2d');
      if (g) { g.filter = 'blur(14px)'; g.fillStyle = '#000'; g.fillRect(30, 30, 68, 68); }
      // Older Safari ignores canvas filters: fall back to a radial fade so it is never a hard square.
      if (g && g.filter !== 'blur(14px)') {
        g.clearRect(0, 0, 128, 128);
        const r = g.createRadialGradient(64, 64, 10, 64, 64, 64); r.addColorStop(0, 'rgba(0,0,0,1)'); r.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = r; g.fillRect(0, 0, 128, 128);
      }
      this.shadowTex = new THREE.CanvasTexture(c);
    }
    return this.shadowTex;
  }

  private wallShadow(w: number, h: number, strength: number, drop: number) {
    const shadow = new THREE.Mesh(this.own(new THREE.PlaneGeometry(w * 1.6, h * 1.6)), this.own(new THREE.MeshBasicMaterial({
      map: this.shadowTexture(), transparent: true, opacity: strength, depthWrite: false, color: 0x000000,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    })));
    shadow.position.set(drop * 0.4, -drop, 0.002);
    shadow.raycast = () => undefined;
    shadow.userData.skipBounds = true;
    return shadow;
  }

  /**
   * A real frame built round the picture: it always takes the picture's own shape (a tall photo gets a tall
   * frame), with a chosen moulding (finish and width), an optional mat, and a box depth that throws a soft
   * shadow on the wall. Layers are spaced in depth so nothing flickers (no z-fighting).
   */
  private framed(image: HTMLImageElement, item: RoomDecor) {
    const group = new THREE.Group();
    const { mesh, w, h } = this.picturePlane(image, false, item);
    const finish = finishOf(item);
    const frameMat = this.own(new THREE.MeshStandardMaterial(finish));
    const lipMat = this.own(new THREE.MeshStandardMaterial({ ...finish, color: new THREE.Color(finish.color).multiplyScalar(0.62).getHex() }));
    const mat = item.mat === 'none' ? 0 : DECOR_MAT;
    const bar = decorFrameBar(item.frameWidth);
    const depth = 0.03 + item.depth * 0.09;
    const W = w + mat * 2; const H = h + mat * 2;
    if (mat > 0) {
      const matPlane = new THREE.Mesh(this.own(new THREE.PlaneGeometry(W, H)),
        this.own(new THREE.MeshStandardMaterial({ color: MAT_COLOUR[item.mat as Exclude<RoomDecor['mat'], 'none'>], roughness: 0.95 })));
      matPlane.position.z = depth * 0.35;
      group.add(matPlane);
    }
    mesh.position.z = depth * 0.35 + 0.006;
    group.add(mesh);
    const horiz = this.own(new THREE.BoxGeometry(W + bar * 2, bar, depth));
    const vert = this.own(new THREE.BoxGeometry(bar, H, depth));
    for (const [geo, x, y] of [[horiz, 0, H / 2 + bar / 2], [horiz, 0, -H / 2 - bar / 2], [vert, W / 2 + bar / 2, 0], [vert, -W / 2 - bar / 2, 0]] as const) {
      const piece = new THREE.Mesh(geo, frameMat);
      piece.position.set(x, y, depth / 2);
      piece.castShadow = true;
      group.add(piece);
    }
    // A thin darker inner lip where the moulding meets the picture, like a real bevel.
    const lip = Math.min(0.012, bar * 0.35);
    const lipH = this.own(new THREE.BoxGeometry(W + lip * 2, lip, depth * 0.5));
    const lipV = this.own(new THREE.BoxGeometry(lip, H, depth * 0.5));
    for (const [geo, x, y] of [[lipH, 0, H / 2 + lip / 2 - 0.0005], [lipH, 0, -H / 2 - lip / 2 + 0.0005], [lipV, W / 2 + lip / 2 - 0.0005, 0], [lipV, -W / 2 - lip / 2 + 0.0005, 0]] as const) {
      const piece = new THREE.Mesh(geo, lipMat);
      piece.position.set(x, y, depth * 0.55);
      group.add(piece);
    }
    group.add(this.wallShadow(W + bar * 2, H + bar * 2, 0.28 + item.depth * 0.22, 0.02 + depth * 0.35));
    return group;
  }

  /** A transparent PNG straight on the wall: no frame, no border. */
  private cutout(image: HTMLImageElement, item: RoomDecor) {
    const { mesh } = this.picturePlane(image, true, item);
    mesh.position.z = 0.004;
    return mesh;
  }

  /** Draw the words onto a canvas: one colour, optionally with a glow round them (neon). */
  private static textCanvas(item: RoomDecor, fill: string, glow: { color: string; blur: number } | null, lineWidth = 0) {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const size = 120;
    const font = `${item.font === 'sans' ? 700 : 500} ${size}px ${FONT[item.font]}`;
    ctx.font = font;
    const lines = item.text.trim().split(/\n+/).slice(0, 4);
    const width = Math.max(...lines.map((line) => ctx.measureText(line).width), size);
    // Same margins as before for plain text (so saved projects keep their size); room for the glow otherwise.
    const mx = size * (glow ? 1.0 : 0.5);
    const my = size * (glow ? 1.0 : 0.3);
    // Never wider than 2048 (phones), scaled down to fit when the words are long.
    const k = Math.min(1, 2048 / (width + mx * 2));
    canvas.width = Math.ceil((width + mx * 2) * k);
    canvas.height = Math.ceil((lines.length * size * 1.25 + my * 2) * k);
    ctx.scale(k, k);
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const cx = (canvas.width / k) / 2;
    const y0 = my + size * 0.625;
    const draw = () => lines.forEach((line, i) => {
      if (lineWidth > 0) ctx.strokeText(line, cx, y0 + size * 1.25 * i);
      else ctx.fillText(line, cx, y0 + size * 1.25 * i);
    });
    ctx.fillStyle = fill; ctx.strokeStyle = fill; ctx.lineWidth = lineWidth; ctx.lineJoin = 'round';
    if (glow) {
      // Neon: a wide coloured glow, then the tube, then a bright core.
      ctx.shadowColor = glow.color; ctx.shadowBlur = glow.blur;
      draw(); draw();
      ctx.shadowBlur = glow.blur * 0.35; draw();
      ctx.shadowBlur = 0;
      ctx.fillStyle = 'rgba(255,255,255,0.75)'; ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = lineWidth * 0.4;
      draw();
    } else {
      // Painted words get a faint soft shadow, as before; the slices of raised letters do not need one.
      if (lineWidth === 0 && fill !== '#ffffff') { ctx.shadowColor = 'rgba(0,0,0,0.28)'; ctx.shadowBlur = 6; }
      draw();
    }
    return { canvas, aspect: canvas.width / canvas.height, lines: lines.length, size: size * k, scale: k };
  }

  private textPlane(canvas: HTMLCanvasElement, height: number, aspect: number, material: THREE.Material) {
    const texture = this.own(new THREE.CanvasTexture(canvas));
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = this.anisotropy;
    (material as THREE.MeshStandardMaterial).map = texture;
    return new THREE.Mesh(this.own(new THREE.PlaneGeometry(height * aspect, height)), material);
  }

  /**
   * Wall text with a real look: flat paint, raised 3D letters (stacked slices, so the sides show when you
   * look from an angle, with a soft shadow on the wall), a neon tube (glows, stays lit when the room dims),
   * or a lit sign like a shop sign (raised dark letters with a glowing face).
   */
  private text(item: RoomDecor) {
    const style = item.textStyle;
    const flat = RoomDecorLayer.textCanvas(item, style === 'flat' ? item.color : '#ffffff', null);
    if (!flat) return null;
    // Height in scene units, as it has always been: about half a unit a line, long lines kept from getting huge.
    const h = 0.5 * Math.min(1, 2.4 / flat.aspect) * Math.min(flat.lines, 2);
    const group = new THREE.Group();
    if (item.font === 'script' && !document.fonts.check(`500 40px "Wall Handwriting"`)) {
      void document.fonts.load('500 100px "Wall Handwriting"').then(() => { if (!this.disposed) this.rebuild(); }).catch(() => undefined);
    }
    if (style === 'flat') {
      const material = this.own(new THREE.MeshStandardMaterial({
        transparent: true, depthWrite: false, roughness: 1, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
      }));
      RoomDecorLayer.blend(material, item);
      const mesh = this.textPlane(flat.canvas, h, flat.aspect, material);
      mesh.position.z = 0.004;
      group.add(mesh);
      return group;
    }
    if (style === 'neon') {
      const neon = RoomDecorLayer.textCanvas(item, item.color, { color: item.color, blur: 46 * 1 }, 7);
      if (!neon) return null;
      const nh = h * (neon.canvas.height / flat.canvas.height) * (flat.scale / neon.scale);
      const material = this.own(new THREE.MeshBasicMaterial({
        transparent: true, depthWrite: false, toneMapped: false, opacity: item.opacity,
        blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      }));
      const mesh = this.textPlane(neon.canvas, nh, neon.aspect, material);
      mesh.position.z = 0.02;
      group.add(mesh);
      return group;
    }
    // Raised and lit letters: a stack of slices gives real depth from any angle (fewer slices on slow phones).
    const depth = 0.015 + item.depth * 0.07;
    const slices = this.lowTier ? 4 : 9;
    const alphaTex = this.own(new THREE.CanvasTexture(flat.canvas));
    alphaTex.anisotropy = this.anisotropy;
    const base = new THREE.Color(style === 'lit' ? '#232027' : item.color);
    const sideMat = this.own(new THREE.MeshStandardMaterial({
      map: alphaTex, color: base.clone().multiplyScalar(style === 'lit' ? 1 : 0.6), alphaTest: 0.5, roughness: 0.6, metalness: style === 'lit' ? 0.4 : 0.05,
      emissive: style === 'lit' ? new THREE.Color(0) : base.clone().multiplyScalar(0.12), emissiveMap: alphaTex,
    }));
    sideMat.opacity = item.opacity;
    const geo = this.own(new THREE.PlaneGeometry(h * flat.aspect, h));
    for (let i = 0; i < slices; i++) {
      const slice = new THREE.Mesh(geo, sideMat);
      slice.position.z = 0.006 + (depth * i) / slices;
      slice.castShadow = true;
      group.add(slice);
    }
    // The face on top: the letter colour (raised) or glowing light (lit sign).
    const faceMat = style === 'lit'
      ? this.own(new THREE.MeshBasicMaterial({ map: alphaTex, color: new THREE.Color(item.color), alphaTest: 0.5, toneMapped: false }))
      // A touch of self-light so painted letters read in a dim room, like a lit shop wall.
      : this.own(new THREE.MeshStandardMaterial({ map: alphaTex, color: base, alphaTest: 0.5, roughness: 0.45, metalness: 0.1,
        emissive: base.clone().multiplyScalar(0.35), emissiveMap: alphaTex }));
    const face = new THREE.Mesh(geo, faceMat);
    // A full slice step above the last slice, so the face never fights with it (no flicker).
    face.position.z = 0.006 + depth + depth / slices;
    group.add(face);
    if (style === 'lit') {
      // The sign's light spills softly onto the wall round the letters.
      const halo = RoomDecorLayer.textCanvas(item, item.color, { color: item.color, blur: 60 }, 0);
      if (halo) {
        const hh = h * (halo.canvas.height / flat.canvas.height) * (flat.scale / halo.scale);
        const haloMesh = this.textPlane(halo.canvas, hh, halo.aspect, this.own(new THREE.MeshBasicMaterial({
          transparent: true, opacity: 0.35 * item.opacity, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending,
          polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
        })));
        haloMesh.position.z = 0.003;
        haloMesh.raycast = () => undefined;
        haloMesh.userData.skipBounds = true;
        group.add(haloMesh);
      }
    } else {
      group.add(this.wallShadow(h * flat.aspect * 0.8, h * 0.8, 0.22 + item.depth * 0.2, 0.015 + depth * 0.6));
    }
    return group;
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
    const wood = this.own(new THREE.MeshStandardMaterial({ color: finishOf(item).color, roughness: 0.6, metalness: finishOf(item).metalness }));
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
    this.shadowTex?.dispose();
    this.shadowTex = null;
    this.group.removeFromParent();
  }
}
