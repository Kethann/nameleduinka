# Team handoff notes (read this first)

These notes let any coding agent (Claude Code, Codex, others) or person continue this project without the original conversation. Update the **Status** and **Next steps** sections whenever you finish a piece of work.

## The product

A web AR platform. Pointing a phone at a printed poster, photo, painting or gift card plays a video with sound on it, with depth layers and effects. "Enter experience" then opens a 3D room of media around the viewer. A creator editor builds all of this.

- **Owner's rules:**
  - Everything must be **free** to use and host: open-source libraries, Cloudflare free tier, free or local AI.
  - **No errors.** Test everything.
  - It must be **smooth**.
  - Keep wording simple.
- **Future:** native iOS and Android apps. Keep logic in plain TypeScript modules (`src/content`, `src/effects`, `src/analysis`, `src/ai`), separate from the React UI, so it can be reused (for example with React Native or Capacitor). Native apps would also give real object tracking (ARKit/ARCore) and walking around content.
- **Scale today:** small (personal use, a few posters and gifts). No accounts or server yet.
- **Original plan:** phases 0–6. Phases 0–2 are done and Phase 3 is local-only; the README has the full table.

## How to work here

| Task | Command |
|---|---|
| Install | `npm install` (works on Windows; `stubs/canvas` replaces a native MindAR dependency we never use) |
| Develop | `npm run dev`; on a phone, `npm run dev:phone` (HTTPS on your network) |
| **Verify** | `npm run check` = type-checks + unit tests + MCP test + build + end-to-end browser test. **Must pass before you call anything done.** |
| Sample content | `npm run sample` (Python + Pillow + ffmpeg-static), then it compiles `public/content/targets.mind` in headless Chrome |
| Deploy | `npx wrangler login` once (the owner must do this), then `npm run deploy` |

- **The end-to-end test** (`scripts/e2e.mjs`) runs the production build in real Chrome with a fake camera (`.e2e/camera.y4m`: the Ember Night poster for 6 s, then a wall for 3 s). It fails on any console error. Screenshots go to `.e2e/*.png`. Look at them; passing checks are not enough to judge visuals.
- **Editing pitfalls:**
  - On this Windows machine, bash heredocs that contain `'` or `\n` inside Python patch scripts have broken files several times. Prefer the editor tool, or a `.py` file with care.
  - Run `node --check` on edited `.mjs` files.
- **New-Chrome gotcha:** scroll methods may return Promises. Never write `useEffect(() => el.scrollIntoView())` with an expression body. Always use a block body.

## Architecture (where things are)

- **Content format:** `src/content/schema.ts` (zod). The whole poster space is in **poster widths**: 1 is the poster width, measured from its centre; y up, z towards the viewer.
  - Room items use degrees and metres.
  - `video.rect` places the video inside a card window.
  - `unlisted` marks a gift.
  - `depth` holds 3D relief.
- **Tracking:** MindAR 1.2.5 core controller (pinned) wrapped by `src/ar/ImageTracker.ts`. We do **not** use MindAR's three.js wrapper, because it imports `sRGBEncoding`, which current three.js removed.
  - `.mind` files are msgpack `{v:2, dataList}`. They are compiled per poster at upload and merged (`src/content/targets.ts`); `pickTarget` takes one out.
- **Scanner:** `src/ar/ScannerEngine.ts`.
  - One shared main `<video>` element for all posters: one decoder, unlocked once by the Start tap.
  - The camera and the main video are **handed off** to the room (`handOff()`), so Enter and Exit never reopen the camera or restart the video.
- **Poster content** (used by both the phone and the editor preview): `src/scene/PosterContent.ts`. It holds the video plane (optionally 3D relief or a card window), layers with motion (`src/scene/motion.ts`, including hand-drawn `path`), effects, and the "experience detected" reveal (`src/scene/reveal.ts`).
- **Effects:** `src/effects/`.
  - `recipe.ts` is the strict schema. Types are embers, smoke, elastic, droplets and paint.
  - `simulation.ts` is the CPU particles (unit-tested).
  - `player.ts` renders them: streak sprites, lit instanced 3D drops with a RoomEnvironment env map.
  - `paint.ts` is the GPU wet-paint fluid. It advects a source-UV field, so the artwork itself flows.
  - **Custom shaders must decode video textures** with `videoToLinear()`. three.js only does this inside its built-in materials.
- **Room:** `src/room/RoomEngine.ts`. Motion-sensor turning, Recentre, Arrange ("Move things"), with changes saved via `saveRoomLayout`.
- **Analysis (free, in-browser):**
  - `src/analysis/analyzeVideo.ts`: beats, peaks, cuts, hot spots, palette.
  - `recipeFromAnalysis.ts`: rule-based recipe generation (unit-tested).
  - `depth.ts`: Depth Anything V2 Small via transformers.js, for relief and subject cut-out.
- **AI:** `src/ai/`.
  - `changes.ts` is the **single validator** for all AI edits, used by the in-app assistant and the MCP server. AI may only move existing layers and room items and replace the recipe; it can never touch media.
  - `providers.ts` covers Ollama (default, free), OpenAI-compatible servers, and Claude via the official SDK (`claude-opus-5-5`, server-side refusal fallback on).
- **MCP server:** `scripts/mcp-server.ts`. Dependency-free stdio JSON-RPC that edits `public/content/manifest.json`. `.mcp.json` registers it for Claude Code. The test is `scripts/mcp-test.mjs`.
- **Editor UI:** `src/ui/editor/`.
  - `DraftEditor.tsx` holds the form sections.
  - `Preview.tsx` is the interactive 3D preview (drag, scroll for depth, path drawing, room tab).
  - `AssistantPanel.tsx` is the AI chat.
  - Drafts live in IndexedDB (`src/content/drafts.ts`).
- **Viewer UI:** `src/ui/Viewer.tsx`. Routes: `#/` scanner, `#/editor` creator, `#/gift/<id>` gift.
- **Publishing:** the content pack zip (`src/content/exportPack.ts`) is unzipped into `public/`, then deployed.
  - Public posters go to `content/manifest.json` and `targets.mind`.
  - Gifts go to `content/gifts/<id>/` with their own manifest and target. Media paths there are `../../<id>/file`.

## Status (update me)

**Last updated:** 2026-12-01. `npm run check` passes: type-checks, 55 unit tests, the MCP test, the build, and the end-to-end browser test with about 40 steps, including scanning a generated gift card.

**Done and tested:** everything in the README "What it does" section, plus the items below.

### Gift mode (small scale, no server)

- **"New gift" in the creator:**
  - a personal video, up to 60 s and 24 MB (`GIFT_LIMITS`);
  - a message and a from line;
  - "Make gift card", which draws the video's first frame inside a unique confetti frame with the message (`src/gift/card.ts`) and compiles it as the AR trigger;
  - the video plays inside the card window (`video.rect`).
- **Private link** `#/gift/<gift-id>` (hard-to-guess id). It opens a "A gift for you" screen with **Scan the card** or **No card? Open it here**. The second option plays the video in the room around you, which suits NFC tags on 3D objects. Android Chrome can write the link to an NFC tag (`writeNfc`).
- **Loading:** `loadGift(id)` looks in its own published folder `content/gifts/<id>/`, then the public posters, then the browser's drafts.
- **Export pack:** gifts are kept separate from the public manifest.

### Creator redesign ("print studio" identity)

- **Look:** two risograph inks, fluoro pink `#ff5aa5` and medium blue `#4d7cff`, on aubergine `#1c1424`. The font is Bricolage Grotesque Variable (OFL, bundled via `@fontsource-variable`). The one bold element is the misregistered two-ink headline (`.riso`, using `data-text`). Scan hints use crop-mark corners.
  - **Avoid on purpose:** all-caps labels, `A · B · C` strings, monospace labels, identical boxes everywhere.
- **Creator layout:**
  - a top **shortcut bar** that jumps to any step;
  - **steps**, one open at a time (`src/ui/editor/Step.tsx`): Picture, Video, On the poster, Effects, Room. A gift has: Your gift, On the card, Effects, Room;
  - the sticky preview, with the AI helper under it (that column always fits the screen).
- **Effects:** one-tap templates (`src/effects/templates.ts`), "Add effects automatically", a simple effect list with Remove, and the JSON editor under "Advanced: edit as text".
- **Layers and room items:** a thumbnail and a friendly name (`niceName`); exact sliders are folded under "Exact position and size"; drag in the preview to place.
- **Room preview:** shows the scanned picture at the front (angle 0), so creators know where the poster is.

### Owner's notes (answers already given)

- **The room uses the live camera feed.** The dark grid exists only in the creator preview. The front of the room is the direction of the scanned poster.
- **Camera depth and room analysis** (sticking items to walls or floor, occlusion) is **not** in the web version:
  - Android WebXR can do surfaces and hit-test (Phase 5).
  - iPhone needs the native app (ARKit, LiDAR).
  - This is planned for the native apps.
- **Real 3D objects** can't be recognised on the web. Gifts use a card or an NFC tag; object tracking comes with the native apps.

### Editing pitfalls (seen in this project)

- Bash heredocs with quotes or `\n` inside Python patches broke files several times. Write patch scripts with the editor tool, then run them.
- Chrome 158 `scrollIntoView` returns a Promise. React effects must have block bodies.
- e2e clicks by visible text can hit other text (for example "Play the preview…"). Prefer specific selectors.

## Next steps (owner's wishes, in rough order)

1. Real-device testing on an iPhone and an Android phone (only the owner can do this). Fix whatever they find.
2. Phase 4: accounts and the free Cloudflare Workers + D1 + R2 API, so creators publish without zip files. Gifts become truly private (today an unlisted gift is secret only through its hard-to-guess link).
3. Phase 1 measurement: load time and memory with many targets. Phase 6: server-side recognition when the poster count grows.
4. Native iOS and Android apps (owner's future plan): reuse the `src/content`, `src/effects`, `src/analysis` and `src/ai` modules. Add ARKit/ARCore object tracking for real 3D gifts.
5. More effects from the plan: sparks, dust, rain, ribbons, shards, light-burst, shockwave.
6. Room depth and surfaces (owner's request): on Android, use WebXR hit-test so items stick to real floors and walls. In the native apps, use ARKit/ARCore scene understanding (and LiDAR on iPhone Pro) to place items automatically and let real objects hide virtual ones.

## Decision log (what the owner asked for, and what was decided)

Newest last. Add a line whenever the owner asks for something or a decision is made, so the next agent knows the why, not just the code.

All entries are from 2026-12-01.

| Owner's request | What was decided or built |
|---|---|
| Build the AR poster platform from the execution plan; no mistakes, everything working | Phases 0–2 were built, plus the effects engine, the creator and tests (`npm run check`) |
| Personal project: everything must be free | Only open-source tools, Cloudflare free tier, and free or local AI (Ollama); paid Claude is optional, with the owner's own key |
| No functional errors; as smooth as possible | The end-to-end browser test fails on any console error. Screenshots are reviewed every time. |
| As realistic as possible, not 2D; real paint motion; real particles | GPU wet-paint fluid (the artwork itself flows), lit 3D glossy drops and balls, motion-blur embers, wispy smoke |
| An AR environment: place the video and elements anywhere | Drag in the 3D preview; a Room tab to place items around you; "Move things" in the phone room |
| "Analyse and make it" | Free in-browser video and audio analysis that writes an effects recipe |
| Free deploy | `npm run deploy` (Cloudflare Pages) plus `public/_headers`; the owner must run `npx wrangler login` once |
| PNG images must work | They do; the e2e test uploads PNGs |
| "Tony Stark" style placement, like Meta's AR; turn around and view | Direct grab-and-drag, scroll for depth, and a turn-around room view |
| An "experience detected" moment on match | Scan sweep, glowing edges, toast and vibration; the video starts about 0.85 s later |
| Simple text; Enter experience must be smooth | Camera and video are handed over between scanner and room (no reopen), with a quick fade |
| Motion writing | Hand-drawn motion paths that keep the drawing speed (`preset: "path"`) |
| An AI assistant like Claude Code: connect it, MCP, open models | An AI helper in the creator (Ollama, OpenAI-compatible, Claude) and an MCP server for Claude Code; one shared validator |
| Images are mainly real people, paintings, objects | A free depth model gives 3D relief and subject cut-out. Physical 3D objects can't be recognised on the web (they need native apps or NFC). |
| Future: scan a gifted object to play a video | Gift mode: a unique printable card, a private link, NFC for objects |
| "It is small only; add these features" | Gift mode has no server; gifts are unlisted, each in its own folder |
| Notes so other agents (Codex) can continue | This file, plus `CLAUDE.md` pointing here; keep it updated |
| Native iOS and Android apps later | Keep logic in plain TypeScript modules separate from the UI, so it can be reused |
| Room should use camera depth and room analysis | Not possible in web iPhone Safari. Android WebXR comes in Phase 5; native apps are needed for full room understanding (see next step 6). |
| Simpler UI; not a generic AI template; better, easier | The "print studio" redesign: steps, one-tap effects, folded advanced options, a distinctive look |
| Room front = the scanned image; live camera, not graphics | Already true on the phone (live camera, front = poster direction). The creator room preview now shows the picture at the front. |
| Both side and top options to open a feature | A top shortcut bar (with ticks) plus the left sidebar |
| Don't forget the notes | This decision log was added; update it every time |
