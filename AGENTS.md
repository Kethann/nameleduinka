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
- **Room:** `src/room/RoomEngine.ts`. Camera mode (live surroundings, sensor/drag) and Hand mode (simulated backdrop, drag only), Recentre, Arrange ("Move things"), with changes saved via `saveRoomLayout`. `VirtualRoom.ts` owns the lightweight hand-mode shell and floor seams.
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

**Git handoff (2026-12-02):** Owner explicitly requested committing and pushing all current changes to `origin/master`, using `Kethan <Kethann@users.noreply.github.com>` as sole author and committer, without co-author trailers. This includes the gallery feature, wall messages, shared pigment renderer and smooth reveal work. The known full-check scanner-homepage failure is disclosed, not fixed or hidden by this handoff.

**Smooth reveal refinement (2026-12-02):** Widened the gallery brush feather, reduced bristle noise, extended entry to 48% of each media slot's travel with a 24% opacity ramp, and added quintic edge easing. Image/aura now use continuous alpha compositing instead of a max crossover, with a lower discard threshold for softer onset. No tiled reveal or experimental frame ribbons restored. Typecheck, all 89 unit tests, MCP and build pass; the three-stage Chrome reveal check passes and the early-stage screenshot was reviewed. Full check remains red on the known scanner-homepage assertion.

**Brush-reveal block fix (2026-12-02):** Removed the gallery media shader's quantized `floor(vUv * 6.0)` reveal cells, which created square image patches before brush strokes. Reveal now uses a continuous directional sweep with elongated bristle noise, an oval support-edge fade and an explicit zero-entry fade shared by the image and aura. Existing frame, content and extraction timing are preserved; no reverted frame-ink experiment was reintroduced. Typecheck, 89 unit tests, MCP and build pass. `node scripts/gallery-reveal-e2e.mjs` passes in Chrome at three timeline stages; `.e2e/gallery-brush-{290,400,650}.png` are generated and early/middle screenshots reviewed. Full `npm.cmd run check` still fails at the existing scanner-homepage poster-list assertion, as the default route opens the gallery.

**Extraction rollback (2026-12-02):** At the owner's request, reverted only the latest experimental frame-ink ribbons, canvas extraction warp, pause-clock change and partial-return remapping. Deleted their three new implementation/test files. Existing gallery extraction and the handwritten wall-message feature are preserved. Typecheck and all 88 unit tests pass; the previously documented scanner-homepage e2e mismatch remains unresolved.

**Wall messages (2026-12-02):** The gallery's VFX Director now has **Write on the wall**: up to 180 characters, newlines, left/right of the picture, automatic/red/blue ink and writing size. **View message** frames the decal for the viewport and collapses the controls; reopen VFX Director to edit. This is typed handwritten-style lettering on the simulated gallery wall, not freehand input or physical-wall tracking. Messages are session-only, explicitly disclosed in the UI. Caveat is bundled in `public/fonts/caveat/` with its OFL license (no runtime CDN). Pure wrapping logic is in `src/content/wallMessage.ts`; one wall-lit transparent decal redraws only on edits or initial font load, with late-load/disposal guards. Verification: 88 unit tests, typecheck, MCP and production build passed. `node scripts/wall-message-e2e.mjs` passed, and desktop/phone screenshots `.e2e/wall-message-{desktop,phone}.png` were reviewed. **Full `npm.cmd run check` is not green:** the existing scanner e2e fails at its first assertion, because the gallery update in `App.tsx` replaced the scanner homepage. That unrelated routing change has been preserved; do not treat the older all-green status below as verification of the current gallery revision.

**New reference adaptation (2026-12-02):** the owner supplied `liquid_paint_snap_energy_smoke_multi_form_splash_gallery_vfx.html` and asked to improve the app from it. `InkFlow.ts` now uses three GPU batches instead of long liquid tubes: curved splash sheets (five shader forms), domain-warped soft pigment smoke and fine spray points. Reusable generation and shaders are in `src/effects/pigment.ts` and `pigmentShaders.ts`. High tier: 64 splashes / 24 smoke / 420 spray; low: 28 / 10 / 140 with reduced subdivisions. Source pixels, aspect, saved mode values, finish, size, pause/replay, gift boundaries and reduced motion remain supported. Editor names now match the shapes: Smoke & splashes, Liquid sheets, Sweeping arcs, Fine splashes. No room reconstruction, heuristic semantic labels, saturation boost, CDN dependencies or camera choreography imported. This supersedes the old stream-renderer details below. Visual review prompted physically lit paint films with analytic normals and studio reflections, smaller hero shapes and less forward reach. Final `npm.cmd run check` passed: 85 unit tests, MCP test, production build and all 41 browser steps, with no console errors. Fresh scanner, mixed/arcs, settled and mobile screenshots reviewed. Tests ran outside the sandbox for the documented MCP startup restriction. Local app confirmed at http://127.0.0.1:5173/. Real-phone performance and artistic review remain with the owner.

**Effect refinement (2026-12-02):** reduced oversized paint volume and replaced high-frequency crumpling with broad travelling swells, pinched necks and rounded tips. Gravity builds during the reveal. Detached drops now use damped arcs, gradually round off and shrink away before the reveal ends; their orientation follows travel. Source colours, finish controls and shared scanner/preview rendering remain. This is procedural real-time paint; cinematic compositing still needs authored assets. Added deterministic drop lifecycle coverage. Full `npm.cmd run check` passed: 83 unit tests, MCP, production build and 41 browser steps. Fresh mixed/pour and mobile screenshots reviewed; surfaces are smoother, though the effect remains stylised. Full checks required escalation for the documented sandbox MCP startup issue. Phone motion/performance review remains with the owner.

**Last updated:** 2026-12-02. `npm.cmd run check` passes in full: type-checks, 82 unit tests, the MCP test, the build, and 41 end-to-end browser steps. Camera mode and Hand mode are implemented and verified: live surroundings versus a simulated 3D room, shared placements/playback, sensor-independent dragging, camera-denied fallback and visible-camera restoration on return to scanning. Fresh phone/landscape room screenshots were reviewed; the simulated floor was raised after visual review. Tests also cover the existing ink finishes, gift/photo scanning, editor and publishing. No real-wall detection is claimed. Local development is running at http://127.0.0.1:5174/. The full check ran outside the sandbox because sandboxed MCP startup can fail with Windows `uv_os_get_passwd` ENOMEM. Physical-phone performance remains to be checked by the owner.

### Camera and Hand modes

- **Git handoff:** owner requested committing and pushing these changes to `Kethann/nameleduinka`, branch `master`, with Kethan as sole author. Use the existing repository identity `Kethan <Kethann@users.noreply.github.com>` for author and committer, without co-author trailers. Do not rewrite old commits or force-push. The global Git identity is different; use per-command overrides rather than changing global settings.

- Viewer buttons switch the existing RoomEngine rather than rebuilding it. Media positions, elements, sound and time remain shared. Camera mode uses live video and motion sensors (drag fallback); Hand mode uses the simulated shell and drag only.
- `VirtualRoom.ts` has two lightweight render objects, no new assets or dependencies, bounded floor seams and explicit resource disposal. The shell never writes depth over media. It is a visual backdrop, not a scan or measured replica of the real room.
- Hand mode keeps an open camera warm and hidden, with an explicit UI notice. Camera failure selects Hand mode. Exiting Hand mode back to the scanner restores the same feed's visibility; leaving a standalone gift stops it.
- Tests verify unchanged playback/camera identity, Hand-mode placement, sensor-independent input selection, no-camera fallback, mobile/landscape control bounds and shell disposal. Screenshots: `3b-hand-room`, `3c-hand-phone`, `3c-hand-landscape`, `4-room-turned`, `9b-hand-no-camera` in `.e2e/`.

### Ink and brush video entrance

- **Gemini reference adaptation (2026-12-02):** `liquid-paint-snap.html` was reviewed as reference, not executed or imported as an app. See `docs/liquid-paint-reference.md`. Adapted curved/twisting paint, local source-colour marbling, staggered lift/spread/settle, and Wet gloss / Soft satin / Matte paint. Camera mode keeps the live view; the owner's later request adds a separate simulated Hand mode (see below). Do not claim real-wall detection. The sample's brightness/contrast “skin/hair/eyes” labels are not semantic segmentation.
- `ImagePigment.samples` now records actual opaque source pixels and a visible neighbour, avoiding emitters in a centroid's empty or wrong-colour region. The renderer converts samples to linear RGB once, uses transported cross-section frames, and melts geometry back towards its source rather than only shrinking it in place. Detail is capped at 12 streams / 40 segments / 10 sides (low: 6 / 26 / 8); drops stay instanced. Paint finish is optional in the schema, defaults to wet, and mode/size edits preserve it. Preview and scanner share this implementation.
- Regression coverage added for real-pixel anchors, neighbour colours, finish validation, settling, finite renderer buffers, pause/replay determinism and disposal including late image loads. Browser coverage adds all finishes, save/reload retention and settled/mobile screenshots (`14-photo-*`). No new packages, network services or generated art were added.
- `video.entrance` optionally stores `style` (`ink`, `brush`, `none`), `duration` (0.6–4 seconds), `lift` (0–0.2 poster widths), and `flow: { mode: mixed|pour|ribbon|splash, size: 0.4–1.6 }`. Older regular posters default to ink with mixed flows; brush defaults to ribbons; card windows default to plain video.
- `src/scene/entrance.ts` holds pure timing/default logic; `ink.ts` holds the shared video/paint boundary shader. The old flat splatter sheet has been replaced by `src/scene/InkFlow.ts`: raised, glossy, deforming liquid meshes and instanced drops. It shares the existing studio reflection map with particle effects. The video's and wet-paint shaders still share an edge mask and correct video colour decoding.
- `src/analysis/imagePalette.ts` extracts visible picture colours and their image positions, locally at 96 px; no AI or server. `src/effects/inkFlow.ts` holds reusable pure flow geometry logic: varying width, speed, curls, taper and forward depth. Colours come from the still picture, not the moving video or UI theme. Unreadable external images skip streams instead of inventing colours; the editor palette component explains the failure.
- Under Video, **Picture colours**, **Ink flow** and **Flow size** make this visible and editable. New photo-demo drafts use a 3.4-second mixed reveal; existing drafts keep their saved duration. Replaying resets the deterministic flow; paused progress skips geometry work. Low-tier rendering uses fewer streams, segments and drops. All owned geometry/materials are disposed, including late image-load cancellation.
- Visual checks: `.e2e/13-photo-flow-{mixed,pour,ribbon,splash,mobile}.png`. New pictures initially face front with space for the effect; Face front recalculates framing from aspect, flow size and viewport shape. Unit tests cover palette/source colour, transparent/empty images, variation, sizes, deterministic pause/replay geometry, endpoint volume and schema compatibility.
- Ink begins when decoded frames actually play. Pause/tracking loss freezes progress; reacquisition resumes it. Reduced-motion mode skips the entrance. Normal layers fade and move forward with the entrance; prepared depth maps still work.
- Preview has **Replay reveal** and **Face front** in poster view. Gift-card windows do not get exterior splatter or forward lift.
- The outflows are procedural 3D liquid shapes, not a physical fluid solver or a recreation of the stock-photo reference. The existing Living paint effect separately provides fluid surface motion. Depth comes from a still image; moving subjects need appropriate cut-out media or authored layers. The printed picture remains visible behind the transparent ink edge. Streams retract by the end of the reveal so playback remains clear.
- Tests cover both styles, plain mode, replay/pause/resume, fluid paint, existing analysis/placement/room flows and responsive section navigation. A repeated run found animated shortcut scrolling could move a different control under a rapid next click; shortcuts now jump immediately. The helper heading only sticks inside the desktop inspector, not under the mobile page header.

### Real-photograph demo

- **Creator → Try real photo** imports a ready draft with a real mountain-lake photograph by Marlon Martinez / Pexels, an eight-second silent zoom clip, an ink entrance, subtle estimated relief and two room items. Video controls open first. The guide explains replay, scanning and the difference between still-photo animation and filmed footage.
- `src/content/photoDemo.ts` loads bundled assets only and validates the target. Import never overwrites another draft; reopening preserves edits, and the five-draft limit still applies. Imports/downloads/storage failures show an error rather than a partial project.
- `public/demo/photo/` contains the photograph, clip, compiled target, precomputed depth and `CREDITS.md` (source/license). `node scripts/build-photo-demo.mjs` rebuilds clip/target/depth using ffmpeg, MindAR and the existing free local depth model. The photo itself is not AI-generated. The depth map estimates relative depth from a still, not real geometry or per-frame video depth. It is intentionally mild (0.045 poster widths).
- No model download is needed to import the finished demo. The public sample manifest is unchanged; the demo becomes scan-ready through **Scan my drafts**. Show **Open scan picture** on another screen or print it. Drafts remain browser/device-local.
- Unit tests cover readiness, independent IDs, failed/missing assets and invalid target count. Browser tests import/reopen it, play the reveal, check mobile overflow and feed the actual photograph to a fake camera to verify recognition and playback. Screenshots use `11-photo-*` and `12-photo-scanned.png`.

### Compact creator refinement

- Reduced headings, panel gaps and step padding; removed the deep form indentation. Kept primary form actions at least 44 px tall.
- Shortened helper text; scan feature counts, preview gesture instructions and AI examples expand on demand.
- Sliders now use a label above an aligned range, numeric field and unit; decimal values fit without clipping. Preview text uses its own high-contrast dark palette.
- Added responsive overflow checks across all five editor steps at four widths. Ready-state assertions use `.status.ready` rather than depending on exact wording.
- Responsive screenshots now follow the Face front reset and show the poster head-on; orbit remains available.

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

- **Two viewer modes (latest request):** Camera mode shows live surroundings with virtual placements. Hand mode shows a lightweight simulated room with those same placements; swipe/drag looks around 360°, independently of device motion. Switches reuse the same renderer, media, clock and layout. The front remains the scanned poster's direction. The creator's grid is an editing aid, not the live-camera background.
- An already-open camera stays active but hidden in Hand mode for instant return; the UI explicitly discloses this. A denied/unavailable camera falls back to Hand mode and disables the Camera button for that room session. Hand → scanner handoff restores camera visibility. Exiting a standalone gift or stopping the scanner releases the stream. The simulation does not measure the real room, surfaces or occlusion.
- **Camera depth and room analysis** (sticking items to walls or floor, occlusion) is **not** in the web version:
  - Android WebXR can do surfaces and hit-test (Phase 5).
  - iPhone needs the native app (ARKit, LiDAR).
  - This is planned for the native apps.
- **Real 3D objects** can't be recognised on the web. Gifts use a card or an NFC tag; object tracking comes with the native apps.

### Editing pitfalls (seen in this project)

- Bash heredocs with quotes or `\n` inside Python patches broke files several times. Write patch scripts with the editor tool, then run them.
- Chrome 158 `scrollIntoView` returns a Promise. React effects must have block bodies.
- e2e clicks by visible text can hit other text (for example "Play the preview…"). Prefer specific selectors.
- Sticky panels in the creator: only the header, the left shortcut bar, the centre preview and the right AI helper are sticky. Do not make the project dock (`.draft-list`) sticky again; it slid over the preview and the helper's Settings button and broke the e2e AI step.
- Never ship a built file over 25 MiB (Cloudflare Pages free limit). `vite.config.ts` drops the unused ONNX Runtime wasm (transformers.js loads it from jsDelivr) and fails the build if any file is too big.

## Next steps (owner's wishes, in rough order)

- After the Git handoff, verify the pushed gallery on the owner's devices; pushing does not deploy the website. Resolve the known scanner-homepage e2e mismatch before claiming the entire suite is green.

- Have the owner judge the softened reveal with their own media locally; preserve the organic boundary and gradual opacity ramp when tuning speed.

- Check the continuous gallery brush reveal with the owner's uploaded photos/videos on a real phone; the tiled square reveal should not be restored.

- Keep the existing paint extraction unchanged following the owner's rollback request; obtain a new direction before reintroducing the experimental frame-flow treatment.

- Resolve the gallery-versus-scanner entry-route decision, then restore the full end-to-end suite. Verify wall lettering on real phones; decide whether messages should later be saved/exported with poster content (currently session-only).

For the newer splash/smoke renderer, check side views and close-up scans on phones, including fill-rate cost of translucent smoke and source-colour fidelity. The smoke is shader-shaped and the splash sheets are curved surfaces; neither is a volumetric fluid solver. Keep automatic settling for scanner playback.

Review the refined paint motion on physical phones using **Try real photo → Replay reveal**, especially smooth highlights, droplet motion and whether the streams leave enough of the image visible.

Verify the pushed revision on the owner's devices; pushing to GitHub does not deploy the website. Keep future commit attribution consistent with the Git handoff above.

1. Real-device testing on an iPhone and an Android phone (only the owner can do this). Start with **Try real photo**, compare the four Ink flow modes and three Paint finishes, then scan a print or a second screen using **Scan my drafts**. Test Camera ↔ Hand switching, 360° touch drag with sensors enabled, placement in both modes, visibility on return to scanning, and camera-denied fallback. Check source-colour fidelity, stream frame rate, sound (the demo is silent), tracking loss/resume, reduced motion, keyboard/sliders and landscape orientation. Hand mode is a simulation, not a room scan. Automated checks do not replace device or artistic review; cinematic fluid realism would need authored assets or a more advanced solver.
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
| (2026-12-02) Make the reveal smooth | Broader feather, subtle bristles, longer opacity ramp, quintic easing and continuous image/smoke blending. |
| (2026-12-02) No rectangular blocks before the brush strokes | Replaced quantized square reveal cells with continuous bristles and an organic support edge; added onset fading and shader/browser regression checks. |
| (2026-12-02) Add messages on the wall like real handwriting | Added typed Caveat handwriting to the simulated gallery wall, left/right placement, ink and size controls, wrapping and a phone-aware View message action. No physical-wall anchoring or freehand writing is claimed; session-only for now. |
| (2026-12-02) Improve our app from the supplied energy-smoke / multi-form splash HTML | Replaced long reveal streams with three bounded GPU batches: curved multi-form splashes, pigment smoke and fine spray. Preserved the existing app and playback flow; adapted shaders from the source without importing the gallery shell, manual hold or unsupported room/semantic claims. |
| (2026-12-02) More realistic effects, like After Effects | Refined the existing shared paint effect with smoother surfaces, slimmer streams, gravity, rounded heads and damped detached droplets. Kept free local rendering and bounded geometry; authored cinematic footage remains a separate quality step. |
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
| Make the creator easier, with its main preview in the centre | Desktop studio layout: controls left, interactive preview centre, AI helper right; preview is first on compact screens. Layout responds to the space left in the editor, and preview gestures are touch-safe. |
| Fix creator alignment and overlapping controls | Grid panels now shrink safely, shift cleanly from three columns to two and one, and wrap long hints, tabs, controls and the mobile header. |
| Make the UI and colours better | Kept the two-ink print-studio identity, with higher-contrast aubergine surfaces, calmer depth, and purposeful pink and blue highlights. |
| Improve the whole creator layout and placement | Poster switching and publishing now live in a compact top dock, freeing the main studio for a balanced controls / central preview / helper layout. |
| Make the colours, spacing, options and theme much better | Refined the creator into a gallery-like studio: a compact project dock, a large central stage, quieter surrounding controls, deeper aubergine surfaces, and clear ink-colour emphasis. |
| Leave the product name for later; update the whole theme, colours and presentation | Name stays undecided. The creator visual system was refreshed without changing its working flow: midnight gallery background, clearer contrast, print-ink pink and blue accents, stronger central stage, calmer form panels and a distinct blue AI-helper panel. |
| Make it compatible and resize correctly on every device; use a new UI colour theme | The creator now has three deliberate layouts: three panels on wide screens, tools + main stage with helper below on tablets, and preview-first single column on phones. Small-phone controls use safe-area padding, scrollable tabs, touch-size actions and compact sliders. The palette is now deep navy with coral actions and cyan focus/scan accents. |
| The scanned photo should be analysed and matched like authentication | The scanner already compares live camera features against the compiled target image on-device. It now requires 8 matching frames before accepting a target and tolerates 4 misses before losing it, reducing accidental look-alike triggers. The UI says “Match verified.” This is photo recognition, not identity or cryptographic security authentication. |
| Improve the image analysis | Image target analysis is now a clear scan-readiness assessment: a feature-based quality guide, recognition/tracking feature counts and tailored next-step advice. Poor targets receive a clear replacement warning and fair targets explicitly ask for a real-print test; this remains advisory so intentionally simple posters and generated gift cards can still be exported. The guide is not presented as camera-confidence percentage. |
| Change the dark, AI-looking colours | Replaced the neon dark-dashboard direction with a human print-studio palette: warm paper, charcoal ink, brick-red actions and cobalt selection. The media preview stays dark deliberately, so uploaded images and videos remain easy to judge. |
| Use the supplied colourful fluid reference as the visual direction | Reworked the creator around the reference's visual language without copying its artwork or layout: an electric cyan/blue/magenta field with CSS-made fluid forms behind clean white work panels, while keeping the preview dark for media judgement. |
| Viewing is not good enough; fix visual mistakes | Audited the rendered creator: the sticky shortcut bar could cover project controls, so it now scrolls naturally; Room view now resets to face the scanned picture whenever opened and has a visible “Face front” control. The AI settings panel is visually quieter so it does not compete with the central preview. |
| Don't forget the notes | This decision log was added; update it every time |
| (2026-12-02) Analyse, improve and refine everything | Audit found and fixed: the build shipped a 27 MB unused AI runtime file that Cloudflare's free plan would refuse (deploy would fail); the sticky project dock covered the preview and the AI helper's Settings (the e2e test was failing); AI helper replies overwrote edits made while it was thinking, and its Undo threw away later edits (Undo now only shows while nothing else changed); the effects text box kept stale effects after AI changes; Enter in the AI box sent half-typed words on Asian keyboards; out of view, the Enter button now names the poster it opens. |
| (2026-12-02) Refine spacing and sizes; make text take less room and keep alignment simple | Compact headings, smaller consistent gaps, full-width step content, shorter guidance and expandable help preserve space for the preview. Fixed narrow slider layouts and dark-preview contrast. All checks pass, including new overflow tests at four device widths; fresh screenshots reviewed. |
| (2026-12-02) Dark UI like the black/violet reference, with better text and no navigation/overlap issues | Near-black surfaces, violet accents, readable light text and a system font; compact layout preserved. Fixed shortcut scroll/click races and small-screen helper-heading behaviour. Responsive section navigation is asserted in Chrome. |
| (2026-12-02) Ink/paint should emerge from the matched print, reveal the video with painted borders, and bring depth forward | Added per-poster ink, brush and plain entrances with timing/lift controls and preview replay. Video and fluid paint share an irregular mask; splatter samples video colour and prepared layers rise with the reveal. This is a procedural first version, not automatic Avengers-style 3D reconstruction; next is real-footage and real-phone tuning. |
| (2026-12-02) Import a random real photograph and demonstrate how it works | Bundled a licensed real mountain-lake photo, made a clearly labelled silent zoom animation, compiled its scan target and estimated subtle depth locally. Try real photo loads it without overwriting projects; replay/scan instructions, attribution, unit coverage and a real-photo fake-camera test are included. |
| (2026-12-02) Ink must adopt the picture's palette and come out in different flows and sizes, like the liquid reference | Replaced the flat splatter overlay with locally palette-coloured 3D liquid streams and drops. Mixed, pour, ribbon and splash modes vary thickness, speed, curl and reach; the editor shows source swatches and flow size. This is procedural geometry with glossy lighting, not a physical fluid solver or copied stock artwork. |
| (2026-12-02) Analyse and improve the Gemini liquid-paint HTML for our app; keep camera view with virtual placements | Adapted source-pixel colour marbling, twisting cubic streams, staggered lift/spread/settle and three paint finishes into the existing shared preview/scanner effect. Kept live camera, existing placements and playback handoff; did not import the artificial room, simulated-wall claims or heuristic semantic labels. Added geometry/lifecycle tests and browser persistence/finish checks. |
| (2026-12-02) Two modes: camera shows real surroundings; hand shows a simulated 3D room | Added Camera mode / Hand mode buttons in the viewer. Same media positions and continuous playback, sensor-independent swipe/drag in Hand mode, lightweight simulated shell, camera-denied fallback, and explicit active-camera disclosure. Existing placements and scanner handoff remain; this supersedes the earlier camera-only background decision. |
| (2026-12-02) Push the changes with Kethan as sole author | Use Kethan's existing GitHub noreply identity for the new commit, with no co-authors, and push normally to origin/master. Preserve history and leave global Git configuration untouched. |
