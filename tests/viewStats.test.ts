import { describe, expect, it } from 'vitest';
import { addView, describeDevice, parseViewNote } from '../src/content/viewStats';

describe('view notes', () => {
  it('tells phones, tablets and computers apart', () => {
    expect(describeDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 5, 430)).toEqual({ device: 'phone', system: 'iOS' });
    expect(describeDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari', 5, 820)).toEqual({ device: 'tablet', system: 'iOS' });
    expect(describeDevice('Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari', 5, 412)).toEqual({ device: 'phone', system: 'Android' });
    expect(describeDevice('Mozilla/5.0 (Linux; Android 14; SM-X710) Safari', 5, 800)).toEqual({ device: 'tablet', system: 'Android' });
    expect(describeDevice('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome', 0, 1080)).toEqual({ device: 'desktop', system: 'Windows' });
    expect(describeDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome', 0, 900)).toEqual({ device: 'desktop', system: 'macOS' });
  });
  it('accepts only known values', () => {
    expect(parseViewNote({ device: 'phone', system: 'iOS' })).toEqual({ device: 'phone', system: 'iOS' });
    expect(parseViewNote({ device: 'phone', system: 'Plan9' })).toBeNull();
    expect(parseViewNote('phone')).toBeNull();
    expect(parseViewNote(null)).toBeNull();
  });
  it('adds views and repairs damaged totals', () => {
    const one = addView(null, 'a', { device: 'phone', system: 'iOS' }, 5);
    expect(one).toMatchObject({ id: 'a', views: 1, lastViewAt: 5, devices: { phone: 1 }, systems: { iOS: 1 } });
    const two = addView({ ...one, views: -3, devices: { phone: 'x' } }, 'a', { device: 'desktop', system: 'Linux' }, 9);
    expect(two.views).toBe(1);
    expect(two.devices).toEqual({ phone: 0, tablet: 0, desktop: 1 });
    expect(two.systems.iOS).toBe(1);
  });
});

import { autoFrameCount, clampTrim, formatTime, frameTimes } from '../src/content/videoFrames';
describe('video part and frames', () => {
  it('spreads frames evenly inside the chosen part', () => {
    expect(frameTimes(2, 8, 3)).toEqual([3, 5, 7]);
    expect(frameTimes(0, 1, 1)).toEqual([0.5]);
  });
  it('keeps the part inside the clip and at least 0.3 s long', () => {
    expect(clampTrim(-1, 0, 10)).toEqual([0, 10]);
    expect(clampTrim(9.9, 9.95, 10)).toEqual([9.7, 10]);
    expect(clampTrim(3, 4, 10)).toEqual([3, 4]);
  });
  it('picks a sensible frame count and formats times', () => {
    expect(autoFrameCount(1)).toBe(2);
    expect(autoFrameCount(6)).toBe(4);
    expect(autoFrameCount(60)).toBe(8);
    expect(formatTime(3.24)).toBe('0:03.2');
    expect(formatTime(75)).toBe('1:15.0');
  });
});
