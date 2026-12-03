import { describe, expect, it } from 'vitest';
import { resolveAppRoute } from '../src/lib/creatorAccess';

describe('separate website entries', () => {
  it('keeps normal entry public and supports direct creator links', () => {
    expect(resolveAppRoute('/', '')).toBe('#/');
    expect(resolveAppRoute('/creator', '')).toBe('#/editor');
    expect(resolveAppRoute('/creator/', '')).toBe('#/editor');
    expect(resolveAppRoute('/cretor', '')).toBe('#/editor');
    expect(resolveAppRoute('/creator/gallery', '')).toBe('#/editor/gallery');
    expect(resolveAppRoute('/creator', '#/')).toBe('#/');
    expect(resolveAppRoute('/', '#/editor')).toBe('#/editor');
  });
});
