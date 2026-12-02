import * as THREE from 'three';
import type { RoomItem } from '../content/schema';
import { roomPosition } from './orientation';

/** A lightweight backdrop, not a scan of the user's room. Media coordinates never change. */
export class VirtualRoom {
  readonly group = new THREE.Group();
  private readonly geometry: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  constructor(items: RoomItem[]) {
    let x = 6, z = 6, bottom = -1.8, top = 4;
    const p = new THREE.Vector3();
    for (const item of items) {
      roomPosition(item.azimuth, item.elevation, item.distance, p);
      const margin = item.width * 1.5 + 1;
      x = Math.max(x, Math.abs(p.x) + margin);
      z = Math.max(z, Math.abs(p.z) + margin);
      // Keep the floor near eye height for a readable room, not far below a large floating video.
      // The shell writes no depth, so it never hides saved media that extends beyond its walls.
      bottom = Math.min(bottom, p.y - Math.max(0.5, item.width * 0.35));
      top = Math.max(top, p.y + Math.max(1, item.width));
    }
    this.group.name = 'simulated-room';
    // Different wall tones and a lighter floor make orientation readable without textures/lights.
    const colours = [0x242130, 0x302b3a, 0x14131c, 0x34303b, 0x252332, 0x302d40];
    const walls = colours.map((color) => new THREE.MeshBasicMaterial({ color, side: THREE.BackSide, depthWrite: false }));
    const box = new THREE.BoxGeometry(x * 2, top - bottom, z * 2);
    const shell = new THREE.Mesh(box, walls);
    shell.position.y = (top + bottom) / 2;
    shell.renderOrder = -20;
    this.group.add(shell);
    this.geometry.push(box);
    this.materials.push(...walls);

    const lines: number[] = [];
    const spacing = Math.max(1, Math.ceil(Math.max(x, z) / 16));
    for (let i = -x; i <= x; i += spacing) lines.push(i, bottom + 0.01, -z, i, bottom + 0.01, z);
    for (let i = -z; i <= z; i += spacing) lines.push(-x, bottom + 0.01, i, x, bottom + 0.01, i);
    // Ceiling seams and vertical corners establish an enclosed 360-degree room.
    for (const side of [-1, 1]) {
      lines.push(-x, top - 0.01, side * z, x, top - 0.01, side * z);
      lines.push(side * x, top - 0.01, -z, side * x, top - 0.01, z);
      for (const back of [-1, 1]) lines.push(side * x, bottom, back * z, side * x, top, back * z);
    }
    const grid = new THREE.BufferGeometry();
    grid.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
    const material = new THREE.LineBasicMaterial({ color: 0x62576e, transparent: true, opacity: 0.5, depthWrite: false });
    const seams = new THREE.LineSegments(grid, material);
    seams.renderOrder = -19;
    this.group.add(seams);
    this.geometry.push(grid);
    this.materials.push(material);
    this.group.visible = false;
  }

  dispose() {
    for (const geometry of this.geometry) geometry.dispose();
    for (const material of this.materials) material.dispose();
    this.group.clear();
    this.group.removeFromParent();
  }
}
