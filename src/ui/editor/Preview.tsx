import { studioVideo } from '../../content/schema';
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { Layer, Motion, Poster, RoomItem } from '../../content/schema';
import { PARTICLE_BUDGET, perfTier } from '../../lib/device';
import { roomPosition } from '../../room/orientation';
import { createVideoElement, MediaPlane, parkInDom, releaseVideo } from '../../scene/media';
import { buildPath, evalMotion, type MotionState } from '../../scene/motion';
import { PosterContent } from '../../scene/PosterContent';

/** What forces a full rebuild (media or effects changed); moves only update in place. */
function structureKey(p: Poster) {
  return JSON.stringify({
    image: p.image,
    aspect: p.aspect,
    video: studioVideo(p),
    depth: p.depth ?? null,
    layers: p.layers.map((l) => [l.id, l.kind, l.src, l.alphaPacked]),
    recipe: p.recipe ?? null,
  });
}

const round = (v: number, n = 3) => Math.round(v * 10 ** n) / 10 ** n;
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const DEG = 180 / Math.PI;

export interface PreviewProps {
  poster: Poster | null;
  roomItems: RoomItem[];
  selectedLayer: string | null;
  onSelectLayer: (id: string | null) => void;
  onLayerPatch: (id: string, patch: Partial<Layer>) => void;
  /** Layer whose motion path is being drawn, or null. */
  drawingFor: string | null;
  onPathDrawn: (id: string, motion: Partial<Motion>) => void;
  onDrawCancel: () => void;
  selectedItem: string | null;
  onSelectItem: (id: string | null) => void;
  onItemPatch: (id: string, patch: Partial<RoomItem>) => void;
}

type View = 'poster' | 'room';

interface RoomView {
  id: string;
  plane: MediaPlane;
}

/**
 * Interactive 3D preview, using the same PosterContent as the phone.
 * Poster view: grab layers and move them; scroll over a layer for depth,
 * Shift+scroll for size, Alt+scroll to rotate; draw motion paths by hand.
 * Room view: stand in the middle, drag to look around, grab items and place
 * them anywhere around you; scroll over an item to move it nearer or farther.
 */
export function Preview(props: PreviewProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const [view, setView] = useState<View>('poster');
  const viewRef = useRef<View>('poster');
  viewRef.current = view;
  const [time, setTime] = useState('0.0 / 0.0 s');
  const [playing, setPlaying] = useState(false);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);

  const world = useRef<{
    scene: THREE.Scene;
    video: HTMLVideoElement;
    content: PosterContent | null;
    print: MediaPlane | null;
    frame: THREE.LineSegments | null;
    roomScene: THREE.Scene;
    roomViews: RoomView[];
    roomPrint: MediaPlane | null;
    roomLook: { yaw: number; pitch: number };
    resetPosterView: () => void;
    framedImage: string | null;
  } | null>(null);

  // ---- one renderer for the lifetime of the panel ------------------------------
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch {
      setWebglError('3D preview needs WebGL, which this browser has turned off.');
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setClearColor(0x10131a);
    renderer.domElement.style.touchAction = 'none';
    host.appendChild(renderer.domElement);

    // Poster scene.
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 100);
    camera.position.set(0.9, 0.35, 2.1);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    const grid = new THREE.GridHelper(4, 16, 0x2a3140, 0x1b202b);
    grid.position.y = -1.2;
    scene.add(grid);
    const outline = () =>
      new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.PlaneGeometry(1, 1)),
        new THREE.LineBasicMaterial({ color: 0x8fe9ff, depthTest: false, transparent: true }),
      );
    const highlight = outline();
    highlight.renderOrder = 50;
    highlight.visible = false;
    scene.add(highlight);
    const pathLine = new THREE.Line(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: 0xffb547, depthTest: false, transparent: true }),
    );
    pathLine.renderOrder = 51;
    pathLine.frustumCulled = false;
    scene.add(pathLine);

    // Room scene: you stand at the centre.
    const roomScene = new THREE.Scene();
    const roomCamera = new THREE.PerspectiveCamera(70, 1, 0.05, 100);
    const floor = new THREE.GridHelper(20, 40, 0x2f3850, 0x1a1f2b);
    floor.position.y = -1.5;
    roomScene.add(floor);
    const ahead = new THREE.Mesh(
      new THREE.RingGeometry(0.18, 0.24, 32),
      new THREE.MeshBasicMaterial({ color: 0xffb547, side: THREE.DoubleSide }),
    );
    ahead.rotation.x = -Math.PI / 2;
    ahead.position.set(0, -1.49, -2); // marks "straight ahead" (where the poster was)
    roomScene.add(ahead);
    const roomHighlight = outline();
    roomHighlight.visible = false;
    roomHighlight.renderOrder = 50;
    roomScene.add(roomHighlight);

    const video = createVideoElement(null, { loop: true, muted: false });
    parkInDom(video);
    const look = { yaw: 0, pitch: 0 };

    const state = {
      scene,
      video,
      content: null as PosterContent | null,
      print: null as MediaPlane | null,
      frame: null as THREE.LineSegments | null,
      roomScene,
      roomViews: [] as RoomView[],
      roomPrint: null as MediaPlane | null,
      roomLook: look,
      framedImage: null as string | null,
      resetPosterView: () => {
        const p = propsRef.current.poster;
        const flow = p && !studioVideo(p).rect && studioVideo(p).entrance?.style !== 'none';
        const padding = flow ? (studioVideo(p).entrance?.flow?.size ?? 1) * 0.9 : 0.2;
        const height = (p?.aspect ?? 1.5) + padding;
        const width = 1 + padding;
        const distance = Math.max(height, width / Math.max(0.1, camera.aspect)) / (2 * Math.tan(camera.fov * Math.PI / 360));
        camera.position.set(0, 0, Math.max(2.5, distance + (flow ? 0.65 : 0.15)));
        controls.target.set(0, 0, 0);
        controls.update();
      },
    };
    world.current = state;

    // ---- pointer interaction ----
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const plane = new THREE.Plane();
    const hit = new THREE.Vector3();
    type Drag =
      | { kind: 'layer'; id: string; dx: number; dy: number; z: number; pointer: number }
      | { kind: 'draw'; id: string; z: number; samples: { t: number; x: number; y: number }[]; pointer: number }
      | { kind: 'look'; x: number; y: number; moved: number; pointer: number }
      | { kind: 'item'; id: string; pointer: number }
      | { kind: 'orbit'; x: number; y: number; moved: number; pointer: number };
    let drag: Drag | null = null;

    const setRay = (e: PointerEvent | WheelEvent, cam: THREE.Camera) => {
      const r = renderer.domElement.getBoundingClientRect();
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      raycaster.setFromCamera(ndc, cam);
    };
    const pickLayer = (e: PointerEvent | WheelEvent): string | null => {
      if (!state.content) return null;
      setRay(e, camera);
      const hits = raycaster.intersectObjects(state.content.layerMeshes(), false);
      return (hits[0]?.object.userData.layerId as string | undefined) ?? null;
    };
    const pickItem = (e: PointerEvent | WheelEvent): string | null => {
      setRay(e, roomCamera);
      const hits = raycaster.intersectObjects(
        state.roomViews.filter((v) => v.plane.mesh.visible).map((v) => v.plane.mesh),
        false,
      );
      return (hits[0]?.object.userData.itemId as string | undefined) ?? null;
    };
    const onPlane = (e: PointerEvent, z: number) => {
      setRay(e, camera);
      plane.set(new THREE.Vector3(0, 0, 1), -z);
      return raycaster.ray.intersectPlane(plane, hit) ? hit : null;
    };
    const layerById = (id: string) => propsRef.current.poster?.layers.find((l) => l.id === id) ?? null;

    const onDown = (e: PointerEvent) => {
      const p = propsRef.current;
      if (viewRef.current === 'room') {
        const id = pickItem(e);
        if (id) {
          p.onSelectItem(id);
          drag = { kind: 'item', id, pointer: e.pointerId };
        } else {
          drag = { kind: 'look', x: e.clientX, y: e.clientY, moved: 0, pointer: e.pointerId };
        }
        renderer.domElement.setPointerCapture(e.pointerId);
        return;
      }
      if (p.drawingFor) {
        const layer = layerById(p.drawingFor);
        const at = layer && onPlane(e, layer.z);
        if (!layer || !at) return;
        controls.enabled = false;
        drag = {
          kind: 'draw',
          id: layer.id,
          z: layer.z,
          samples: [{ t: performance.now() / 1000, x: at.x, y: at.y }],
          pointer: e.pointerId,
        };
        renderer.domElement.setPointerCapture(e.pointerId);
        return;
      }
      const id = pickLayer(e);
      if (id) {
        const layer = layerById(id);
        const at = layer && onPlane(e, layer.z);
        if (layer && at) {
          p.onSelectLayer(id);
          controls.enabled = false;
          drag = { kind: 'layer', id, dx: at.x - layer.x, dy: at.y - layer.y, z: layer.z, pointer: e.pointerId };
          renderer.domElement.setPointerCapture(e.pointerId);
          renderer.domElement.style.cursor = 'grabbing';
          return;
        }
      }
      drag = { kind: 'orbit', x: e.clientX, y: e.clientY, moved: 0, pointer: e.pointerId };
    };

    const onMove = (e: PointerEvent) => {
      const p = propsRef.current;
      if (!drag) {
        // Hover feedback.
        if (viewRef.current === 'poster') {
          renderer.domElement.style.cursor = p.drawingFor ? 'crosshair' : pickLayer(e) ? 'grab' : '';
        } else {
          renderer.domElement.style.cursor = pickItem(e) ? 'grab' : '';
        }
        return;
      }
      if (e.pointerId !== drag.pointer) return;
      switch (drag.kind) {
        case 'layer': {
          const at = onPlane(e, drag.z);
          if (at) p.onLayerPatch(drag.id, { x: round(clamp(at.x - drag.dx, -5, 5)), y: round(clamp(at.y - drag.dy, -5, 5)) });
          break;
        }
        case 'draw': {
          const at = onPlane(e, drag.z);
          if (at) {
            drag.samples.push({ t: performance.now() / 1000, x: at.x, y: at.y });
            const z = drag.z + 0.002;
            pathLine.geometry.dispose();
            pathLine.geometry = new THREE.BufferGeometry().setFromPoints(
              drag.samples.map((s) => new THREE.Vector3(s.x, s.y, z)),
            );
          }
          break;
        }
        case 'look': {
          const per = (roomCamera.fov * Math.PI) / 180 / Math.max(1, host.clientHeight);
          look.yaw += (e.clientX - drag.x) * per;
          look.pitch = clamp(look.pitch + (e.clientY - drag.y) * per, -1.4, 1.4);
          drag.moved += Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y);
          drag.x = e.clientX;
          drag.y = e.clientY;
          break;
        }
        case 'item': {
          setRay(e, roomCamera);
          const d = raycaster.ray.direction;
          p.onItemPatch(drag.id, {
            azimuth: round(Math.atan2(d.x, -d.z) * DEG, 1),
            elevation: round(clamp(Math.asin(clamp(d.y, -1, 1)) * DEG, -80, 80), 1),
          });
          break;
        }
        case 'orbit':
          drag.moved += Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y);
          drag.x = e.clientX;
          drag.y = e.clientY;
          break;
      }
    };

    const onUp = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.pointer) return;
      const p = propsRef.current;
      const d = drag;
      drag = null;
      controls.enabled = true;
      renderer.domElement.style.cursor = '';
      if (d.kind === 'draw') {
        pathLine.geometry.dispose();
        pathLine.geometry = new THREE.BufferGeometry();
        const layer = layerById(d.id);
        const built = buildPath(d.samples.map((s) => ({ ...s, x: s.x - (layer?.x ?? 0), y: s.y - (layer?.y ?? 0) })));
        if (built) {
          p.onPathDrawn(d.id, { preset: 'path', path: built.path, duration: round(built.duration, 2), loop: true });
          setHint('Path saved. It plays in time with the video.');
        } else {
          p.onDrawCancel();
          setHint('Too short. Press “Draw a path” and drag for longer.');
        }
      }
      if (d.kind === 'orbit' && d.moved < 4) p.onSelectLayer(null); // click on empty space
      if (d.kind === 'look' && d.moved < 4) p.onSelectItem(null);
    };

    // Scroll over a layer: depth / size / rotation. Elsewhere: zoom as usual.
    const onWheel = (e: WheelEvent) => {
      const p = propsRef.current;
      if (viewRef.current === 'room') {
        e.preventDefault();
        e.stopPropagation();
        const id = pickItem(e);
        const item = id ? p.roomItems.find((i) => i.id === id) : undefined;
        if (!item) return;
        p.onSelectItem(item.id);
        const f = Math.exp(-e.deltaY * 0.0015);
        if (e.shiftKey) p.onItemPatch(item.id, { width: round(clamp(item.width * f, 0.1, 20), 2) });
        else p.onItemPatch(item.id, { distance: round(clamp(item.distance / f, 0.5, 20), 2) });
        return;
      }
      const id = pickLayer(e);
      const layer = id ? layerById(id) : null;
      if (!layer) return;
      e.preventDefault();
      e.stopPropagation(); // keep the orbit camera from zooming
      p.onSelectLayer(layer.id);
      if (e.shiftKey) {
        p.onLayerPatch(layer.id, { width: round(clamp(layer.width * Math.exp(-e.deltaY * 0.0015), 0.01, 10)) });
      } else if (e.altKey) {
        p.onLayerPatch(layer.id, { rotation: round(clamp(layer.rotation - e.deltaY * 0.05, -360, 360), 1) });
      } else {
        p.onLayerPatch(layer.id, { z: round(clamp(layer.z - e.deltaY * 0.0008, -5, 5)) });
      }
    };

    const el = renderer.domElement;
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
    host.addEventListener('wheel', onWheel, { capture: true, passive: false });

    // ---- render loop ----
    const clock = new THREE.Clock();
    let lastLabel = '';
    const motion: MotionState = { dx: 0, dy: 0, dz: 0, scale: 1, opacity: 1 };
    const lookEuler = new THREE.Euler(0, 0, 0, 'YXZ');
    let elapsed = 0;
    renderer.setAnimationLoop(() => {
      const dt = clock.getDelta();
      elapsed += dt;
      const p = propsRef.current;
      if (viewRef.current === 'poster') {
        controls.update();
        state.content?.update(dt, renderer);
        if (state.print) state.print.mesh.visible = state.print.hasFrame();
        // Selection frame follows the selected layer.
        const mesh = p.selectedLayer ? state.content?.layerMesh(p.selectedLayer) : null;
        if (mesh && mesh.visible && p.selectedLayer) {
          highlight.visible = true;
          highlight.position.copy(mesh.position);
          highlight.quaternion.copy(mesh.quaternion);
          const aspect = state.content!.layerAspect(p.selectedLayer);
          highlight.scale.set(mesh.scale.x * 1.03, mesh.scale.x * aspect * 1.03, 1);
        } else highlight.visible = false;
        renderer.render(scene, camera);
      } else {
        roomCamera.quaternion.setFromEuler(lookEuler.set(look.pitch, look.yaw, 0, 'YXZ'));
        let highlighted = false;
        for (const v of state.roomViews) {
          const item = p.roomItems.find((i) => i.id === v.id);
          if (!item) continue;
          roomPosition(item.azimuth, item.elevation, item.distance, v.plane.mesh.position);
          v.plane.mesh.lookAt(0, 0, 0);
          const m = evalMotion(item.motion, elapsed, motion);
          const w = item.width * m.scale;
          v.plane.mesh.scale.set(w, w, 1);
          v.plane.setOpacity(item.opacity * m.opacity);
          v.plane.mesh.visible = v.plane.hasFrame();
          if (item.id === p.selectedItem) {
            highlighted = true;
            roomHighlight.position.copy(v.plane.mesh.position);
            roomHighlight.quaternion.copy(v.plane.mesh.quaternion);
            roomHighlight.scale.set(w * 1.04, w * v.plane.aspect * 1.04, 1);
          }
        }
        roomHighlight.visible = highlighted;
        if (state.roomPrint) state.roomPrint.mesh.visible = state.roomPrint.hasFrame();
        renderer.render(roomScene, roomCamera);
      }
      const label = `${video.currentTime.toFixed(1)} / ${(Number.isFinite(video.duration) ? video.duration : 0).toFixed(1)} s`;
      if (label !== lastLabel) {
        lastLabel = label;
        setTime(label);
      }
    });

    const resize = () => {
      const w = host.clientWidth;
      const h = host.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h);
      camera.aspect = roomCamera.aspect = w / h;
      camera.updateProjectionMatrix();
      roomCamera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(host);
    resize();
    const onPlay = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    video.addEventListener('play', onPlay);
    video.addEventListener('pause', onPause);

    return () => {
      ro.disconnect();
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
      host.removeEventListener('wheel', onWheel, { capture: true });
      video.removeEventListener('play', onPlay);
      video.removeEventListener('pause', onPause);
      renderer.setAnimationLoop(null);
      state.content?.dispose();
      state.print?.dispose();
      if (state.frame) {
        state.frame.geometry.dispose();
        (state.frame.material as THREE.Material).dispose();
      }
      for (const v of state.roomViews) v.plane.dispose();
      state.roomPrint?.dispose();
      for (const o of [highlight, roomHighlight]) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
      pathLine.geometry.dispose();
      (pathLine.material as THREE.Material).dispose();
      ahead.geometry.dispose();
      (ahead.material as THREE.Material).dispose();
      controls.dispose();
      releaseVideo(video);
      renderer.dispose();
      renderer.domElement.remove();
      world.current = null;
    };
  }, []);

  // ---- rebuild the poster when media or effects change ------------------------
  const poster = props.poster;
  const key = poster ? structureKey(poster) : '';
  useEffect(() => {
    const w = world.current;
    if (!w) return;
    w.content?.dispose();
    w.content = null;
    w.print?.dispose();
    w.print = null;
    w.roomPrint?.dispose();
    w.roomPrint = null;
    if (w.frame) {
      w.frame.geometry.dispose();
      (w.frame.material as THREE.Material).dispose();
      w.frame.removeFromParent();
      w.frame = null;
    }
    if (!poster) return;
    if (w.framedImage !== poster.image) {
      w.resetPosterView();
      w.framedImage = poster.image;
    }
    // The printed poster, just behind the video: what the camera will see.
    const print = new MediaPlane({ kind: 'image', src: poster.image, transparent: false, fixedAspect: poster.aspect });
    print.mesh.position.z = -0.002;
    w.scene.add(print.mesh);
    w.print = print;
    // In the room view, the scanned picture marks the front (angle 0).
    const roomPrint = new MediaPlane({ kind: 'image', src: poster.image, fixedAspect: poster.aspect });
    roomPrint.setOpacity(0.55);
    roomPosition(0, -4, 2.4, roomPrint.mesh.position);
    roomPrint.mesh.lookAt(0, 0, 0);
    roomPrint.mesh.scale.set(0.9, 0.9, 1);
    roomPrint.mesh.renderOrder = -1;
    w.roomScene.add(roomPrint.mesh);
    w.roomPrint = roomPrint;
    const frame = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.PlaneGeometry(1, poster.aspect)),
      new THREE.LineBasicMaterial({ color: 0x4a5670 }),
    );
    w.scene.add(frame);
    w.frame = frame;
    const content = new PosterContent({ ...poster, video: studioVideo(poster) }, w.video, PARTICLE_BUDGET[perfTier()]);
    content.claimVideo();
    w.scene.add(content.group);
    w.content = content;
    // Depends on the structure key only; moves are applied below.
  }, [key]);

  // Moves, sizes and motion: update in place.
  useEffect(() => {
    const c = world.current?.content;
    if (c && poster) c.updateLayerProps(poster.layers);
  }, [poster]);

  // ---- room items: rebuild planes when media changes ---------------------------
  const roomKey = JSON.stringify(props.roomItems.map((i) => [i.id, i.kind, i.src, i.alphaPacked]));
  useEffect(() => {
    const w = world.current;
    if (!w) return;
    for (const v of w.roomViews) v.plane.dispose();
    w.roomViews = propsRef.current.roomItems.map((item) => {
      const plane = new MediaPlane({ kind: item.kind, src: item.src, alphaPacked: item.alphaPacked });
      plane.mesh.userData.itemId = item.id;
      if (plane.video) void plane.video.play().catch(() => undefined);
      w.roomScene.add(plane.mesh);
      return { id: item.id, plane };
    });
    // Depends on the media list only; positions are read every frame.
  }, [roomKey]);

  useEffect(() => {
    if (props.drawingFor) {
      setView('poster');
      setHint('Drag on the poster to draw the path. Your speed is kept.');
    }
  }, [props.drawingFor]);

  const content = () => world.current?.content ?? null;
  const resetRoomView = () => {
    const look = world.current?.roomLook;
    if (!look) return;
    look.yaw = 0;
    look.pitch = 0;
    setHint('Facing the scanned picture. Drag to look around.');
  };

  return (
    <div className="preview">
      <div className="preview-tabs" role="tablist" aria-label="Preview">
        {(['poster', 'room'] as const).map((v) => (
          <button
            key={v}
            role="tab"
            aria-selected={view === v}
            onClick={() => {
              setView(v);
              if (v === 'room') resetRoomView();
            }}
          >
            {v === 'poster' ? 'Poster' : 'Room (turn around)'}
          </button>
        ))}
      </div>
      <div className="preview-canvas" ref={hostRef} data-testid="preview-canvas">
        {webglError && <p className="error-text">{webglError}</p>}
        {!poster && view === 'poster' && <p className="muted overlay-note">Upload a poster image and video to preview.</p>}
        {view === 'room' && props.roomItems.length === 0 && (
          <p className="muted overlay-note">Add media in the Room step to see it here.</p>
        )}
        {hint && (
          <p key={hint} className="preview-hint" onAnimationEnd={() => setHint(null)}>
            {hint}
          </p>
        )}
      </div>
      <div className="preview-bar">
        <div className="preview-actions">
          <button
            className="primary"
            disabled={!poster}
            onClick={() => {
              const c = content();
              if (!c) return;
              if (playing) c.pause();
              else void c.play();
            }}
          >
            {playing ? 'Pause' : 'Play'}
          </button>
          <button
            disabled={!poster}
            onClick={() => {
              const w = world.current;
              if (w) w.video.currentTime = 0;
            }}
          >
            Restart
          </button>
          <button onClick={() => view === 'room' ? resetRoomView() : world.current?.resetPosterView()}
            title="Face the scanned picture again">Face front</button>
          {view === 'poster' && (
            <button disabled={!poster} onClick={() => {
              const c = content();
              if (!c) return;
              c.mainVideo.currentTime = 0;
              c.replayEntrance();
              void c.play();
            }}>Replay reveal</button>
          )}
          <span className="muted time" aria-live="polite">
            {time}
          </span>
        </div>
        <details className="preview-controls">
          <summary>Preview controls</summary>
          <p>
            {view === 'poster'
              ? 'Drag a layer to move it · scroll: depth · Shift+scroll: size · Alt+scroll: rotate · drag empty space to orbit'
              : 'Drag to look around · drag an item to place it · scroll: distance · Shift+scroll: size'}
          </p>
        </details>
      </div>
    </div>
  );
}
