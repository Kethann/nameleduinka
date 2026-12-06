import { describe, expect, it } from 'vitest';
import { copyDraft, draftProblems, referencedPaths, type Draft } from '../src/content/drafts';
import { posterSchema } from '../src/content/schema';
import { DEFAULT_VFX_SETTINGS } from '../src/features/liquid-paint-vfx/types';

describe('duplicating a project', () => {
  it('renames every media path and the id, so the copy is a complete, independent project', () => {
    const id = 'gallery-aaa';
    const poster = posterSchema.parse({
      id, title: 'Summer', image: `${id}/picture.png`, aspect: 1,
      gallery: { settings: DEFAULT_VFX_SETTINGS, clips: [{ src: `${id}/clip-0.mp4`, name: 'a.mp4' }],
        photos: [{ src: `${id}/photo-0.jpg`, name: 'b.jpg' }], texts: [{ text: 'Hi gallery-aaa/' }], decor: [{ src: `${id}/decor-0.png`, name: 'c.png' }] },
    });
    const blob = new Blob(['x']);
    const files = Object.fromEntries([...referencedPaths(poster)].map((p) => [p, blob]));
    const draft: Draft = { id, poster, files, target: new Uint8Array([1, 2, 3]), updatedAt: 1 };
    const copy = copyDraft(draft, 'gallery-bbb', 'Summer (copy)');
    expect(copy.id).toBe('gallery-bbb');
    expect(copy.poster.id).toBe('gallery-bbb');
    expect(copy.poster.title).toBe('Summer (copy)');
    expect(copy.poster.image).toBe('gallery-bbb/picture.png');
    const paths = [...referencedPaths(copy.poster)];
    expect(paths.length).toBe(Object.keys(draft.files).length);
    for (const path of paths) { expect(path.startsWith('gallery-bbb/')).toBe(true); expect(copy.files[path]).toBe(blob); }
    // Only paths are renamed: words typed by the creator stay as written.
    expect(copy.poster.gallery?.texts[0]?.text).toBe('Hi gallery-aaa/');
    expect(draftProblems(copy)).toEqual(draftProblems(draft));
    // The original is untouched and the tracking data is a separate copy.
    expect(draft.poster.image).toBe(`${id}/picture.png`);
    expect(copy.target).not.toBe(draft.target);
    expect(posterSchema.safeParse(copy.poster).success).toBe(true);
  });
});
