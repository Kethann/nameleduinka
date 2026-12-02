import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { VirtualRoom } from '../src/room/VirtualRoom';
import { roomItemSchema } from '../src/content/schema';

describe('hand-mode room backdrop', () => {
  it('is hidden initially and never changes the saved media placement', () => {
    const items = [roomItemSchema.parse({ id: 'photo', kind: 'image', src: 'image.jpg', azimuth: 90,
      elevation: 25, distance: 8, width: 2 })];
    const saved = JSON.stringify(items);
    const room = new VirtualRoom(items);
    expect(room.group.visible).toBe(false);
    expect(room.group.name).toBe('simulated-room');
    expect(JSON.stringify(items)).toBe(saved);
    expect(room.group.children).toHaveLength(2);
    for (const mesh of room.group.children as THREE.Mesh[]) {
      expect(Array.from(mesh.geometry.getAttribute('position').array).every(Number.isFinite)).toBe(true);
    }
    room.dispose();
  });
  it('supports an empty room, keeps geometry bounded, and disposes the backdrop', () => {
    const room = new VirtualRoom([]);
    const shell = room.group.children[0] as THREE.Mesh<THREE.BoxGeometry, THREE.Material[]>;
    const disposeGeometry = vi.spyOn(shell.geometry, 'dispose');
    const disposeMaterial = vi.spyOn(shell.material[0]!, 'dispose');
    expect(shell.geometry.parameters.width).toBe(12);
    const grid = room.group.children[1] as THREE.LineSegments;
    expect(grid.geometry.getAttribute('position').count).toBeLessThan(200);
    room.dispose();
    expect(disposeGeometry).toHaveBeenCalledOnce();
    expect(disposeMaterial).toHaveBeenCalledOnce();
    expect(room.group.children).toHaveLength(0);
  });
});
