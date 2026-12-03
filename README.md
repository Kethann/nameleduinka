# Poster AR

## Publish with R2

Open `/creator` and sign in with the allowed Cloudflare Access email. Add the target picture and videos/photos, arrange the experience, then choose **Finalize experience → Publish finalized project**. Finalize is browser-local; Publish sends the finalized media and settings to the private `arx-media` bucket and makes that experience publicly viewable. No ZIP or redeploy is needed per project. On another phone, open `/`, scan or upload the target picture, wait for **Experience it**, then open it.

Use **Update published project** after correcting and finalizing the same project. **Remove online project** removes the public copy; **Delete project** removes only the browser-local copy. Both ask for confirmation. ZIP export remains under **Offline backup** and is optional. Cloud storage is not an automatic backup of unsaved editing.

The library allows 10 public projects, 24 MiB per media file and 48 MiB per project. Gifts are not published through this public library. One previous revision is retained during updates. Abandoned uploads older than a day are cleaned in bounded batches on subsequent publish/removal operations. R2 free usage is shared across the account, not a hard spending cap. Do not upload confidential media to a public experience.

`wrangler.jsonc` binds R2 and configures the public Access Team domain/AUD and owner email. Every creator API request verifies the signed Access JWT, expected audience/issuer/expiry and owner email; write requests also require a same-origin Origin header. Missing configuration refuses publishing. No passwords, API tokens or OTPs belong in the repository.

Run `npm run test:cloud` after building for isolated signed-identity/browser publishing, independent viewer matching, update and removal checks. It uses in-memory storage, not the live bucket. Run the normal full `npm run check` too. After deploying, `node scripts/deployment-smoke.mjs` verifies public content and Access redirects; it does not impersonate the owner or mutate live projects.

A web-only platform where a printed poster triggers a video with sound. Layers, 3D particles and wet-paint effects come to life around the poster, then the viewer can open a 3D room of media around them. There is no app to install and no QR code.

Everything runs on free, open-source tools. There is no per-view fee and no required paid service. See [Costs and licences](#costs-and-licences).

## What it does

### Gallery scanner (homepage)

The homepage (`/`) is the public viewer: **Scan image** or the upload-picture icon, then **Experience it** after matching and loading. Upload here only matches a target; it does not create content. The viewer has no VFX Director or editing tools. Matching includes published R2 experiences, bundled samples and ready drafts on this device.

**Creator portal** at `/creator` opens the Gallery/VFX workspace for target pictures, video/photo layers, wall writing, effects and placement controls. Production creator pages and APIs require Cloudflare Access email sign-in; public viewing does not. Both recognition paths use MindAR features, not filenames or colour similarity.

**Finalize experience** saves the gallery artwork, up to four video clips, optional photo layers, playback mode, wall message, effects and default viewing mode as one scanner-ready draft. It compiles the actual fitted scan picture and validates every saved media file before committing to IndexedDB. The preview-only demo reel cannot be finalized; add a main video. **Open finalized scan picture** is the image to print or show on another screen. **Reopen saved gallery** restores the finalized version; finalize again to update that same experience. Unfinalized edits are not sent to viewers. Local finalized corrections take precedence over the sample content when matching. In Creator, **Download content pack** includes these settings and all media for deployment; saving locally does not publish to other devices.

Both gallery preview and viewer have touch-sized **Camera** and **Hand** icon buttons. Camera shows the live back camera behind virtual content, hiding the simulated room, room placard and wall/floor splatters. Hand shows the 3D room and drag controls. Switching keeps the same renderer and media; an already-open camera stays warm but hidden in Hand mode, with an explicit notice. Starting a new scan or leaving the gallery stops its camera. Permission failures fall back to Hand mode. Camera overlay is not physical-wall detection, world tracking or occlusion; the wall message remains virtual lettering. Real-phone testing is still needed.

**Experience it** stays disabled during matching, full media downloads, image/video decoding and scene-shader warm-up. Failed or cancelled loads cannot enable it. A finalized gallery restores its saved settings and full gallery media into the existing renderer. Older non-gallery posters still open as picture/main-video adaptations; choose **Open the live AR scanner instead** for their authored AR layers/room layout at `#/scan`. Scanner camera permission is requested only after **Use camera**; its stream is released on match, close or error. Entering an experience whose default is Camera opens a live surroundings feed, with Hand fallback if denied. Uploaded images are analysed locally and only offered in Creator.

Preloading reduces first-view hitches; it cannot guarantee frame rate on every phone. Real-device checks remain necessary. `npm run check` includes the gallery scanner browser test as well as the existing AR tests.

### For viewers (phone)

1. **Start.** Tap Start and allow the camera. On iPhone, also allow motion.
2. **Point at a poster.** A match lifts picture-coloured liquid sheets, splash crowns, curling pigment smoke and fine spray while its video opens through a painted edge. Colours come from the printed picture. Plain video keeps the original scan sweep; reduced-motion mode skips the entrance animation. Playback pauses when the poster leaves view and resumes without restarting the reveal.
3. **Depth and effects.** Layers float in front of or behind the poster. Effects are timed to the video and its beats:
   - glowing embers with motion streaks;
   - wispy smoke;
   - glossy 3D bouncing balls and paint drops;
   - **real paint motion**: the artwork swirls and smears like wet paint with raised, glossy relief, then heals.
4. **3D photos.** Posters with a depth map bulge towards you and shift as you move the phone.
5. **Enter experience.** The poster's video carries straight on, with two switchable views:
   - **Camera mode:** virtual media over your real surroundings; turn the phone to look around (or drag if motion sensors are unavailable).
   - **Hand mode:** the same media positions in a simulated 3D room; swipe or drag to look around 360°. Phone motion does not steer this mode. The room is a backdrop, not a reconstruction of your surroundings.
   - Switching preserves the media and playback. An open camera stays active but hidden in Hand mode for quick switching/back-to-scanner; the UI discloses this. If camera access fails, Hand mode still works. Exit/Stop releases the camera when leaving the viewer session. Use Recentre to face forward.
6. **Move things.** In the room, tap an item to pick it up. It follows where you look; tap again to place it. Closer, Farther, Smaller and Bigger adjust it. In "My drafts" mode the new layout is saved.

### For creators (computer or phone, `#/editor`)

- **Try real photo.** Loads a ready-to-scan mountain-lake photograph, an eight-second silent zoom animation, an ink reveal and two room items. Tap **Replay reveal** below the preview. **Open scan picture** gives you the target to print or show on a second screen; use **Scan my drafts** on the device where you imported it. Reopening the demo preserves your edits. It uses one draft slot and never replaces existing projects.
  - This is a real [photograph by Marlon Martinez / Pexels](https://www.pexels.com/photo/lake-near-mountains-1494708/), not generated imagery. The clip is made from the still, not filmed footage. A precomputed Depth Anything V2 Small map adds subtle estimated relief, not full 3D reconstruction; adjust or remove it under Picture → Make it 3D. See `public/demo/photo/CREDITS.md`; rebuild local demo assets with `node scripts/build-photo-demo.mjs` (downloads the free depth model when building, not when importing).
- **Upload with checks.**
  - Poster image: tracking data is built in your browser and graded good, fair or poor.
  - Main video: MP4 with H.264. The codec is read from the file, so iPhone HEVC clips are caught. It must be 5–15 s long and at most 15 MB.
  - Layers and room items: PNG, WebP or JPEG images, or MP4/WebM video.
- **Make it 3D** (photos of people, paintings, objects). A free AI depth model runs on your device: Depth Anything V2 Small, Apache-2.0. The first use downloads about 25 MB once.
  - **3D strength** turns the poster into real relief.
  - **Cut out the subject** lifts the nearest person or object out as a pop-out layer.
- **Video reveal.** Under Video, choose Flowing ink, Brush strokes or Plain video. Adjust Reveal time (0.6–4 s) and Forward lift (0–0.2 poster widths). Use **Replay reveal** to test and **Face front** to reset the preview angle. The painted edge crops a small part of the video; choose Plain video when every edge must remain visible. Gift-card windows stay plain by default.
  - **Picture colours / Ink flow.** The palette is extracted locally from the picture. Choose Smoke & splashes, Liquid sheets, Sweeping arcs or Fine splashes and adjust Flow size (0.4–1.6). Paint starts on actual source-colour pixels, with subtle nearby-colour marbling. Curved sheets, crowns, arcs and scatter shapes lift with soft smoke and spray, then settle as the video opens. Three GPU batches keep draw calls bounded; lower-end devices use fewer shapes and subdivisions. Existing saved flow settings remain compatible.
  - **Paint finish.** Choose Wet gloss, Soft satin or Matte paint. Changes preserve your chosen flow and size; older drafts default to wet gloss. Pause freezes the geometry and Replay reveal repeats the motion. See [reference adaptation notes](docs/liquid-paint-reference.md) for the Gemini sample analysis and the distinction between its simulated walls and our live-camera placements.
  - These are curved shader-shaped surfaces, soft smoke billboards and point spray, not a physically accurate fluid solver. If an external image blocks pixel access (CORS), the editor explains that colours cannot be read and the effect is omitted; upload the image locally to fix it. No unrelated fallback colours are substituted.
  - This is a procedural ink entrance with relief, not automatic cinematic 3D reconstruction. Depth maps come from the still poster, not each moving video frame. Separate foreground cut-outs are needed for a layered scene like the reference.
- **Grab and place in 3D** (the preview's Poster tab):
  - drag a layer to move it;
  - scroll over it to push it deeper or pull it closer;
  - Shift+scroll to resize, Alt+scroll to rotate;
  - drag empty space to orbit.
- **Motion writing.** Choose "Draw a path" and drag on the poster. The layer follows your drawing at your speed, in time with the video.
- **Room view** (the preview's Room tab). Stand in the middle and drag to look around. Drag items anywhere around you; scroll for distance, Shift+scroll for size.
- **Analyse video and add effects.** This is free and runs in your browser. It finds beats, loud hits, fire-like warm flashes and where they happen, fast motion, scene cuts and the colour palette. It then writes a matching effect recipe for you to review.
- **AI assistant.** Describe what you want ("embers where the fire appears", "float the logo top right"). It sees the poster, key video frames, beats and timing, then edits placement, motion and effects. Every change is checked, and you can undo it.
  - **Ollama** (free, open models on your own computer): install [Ollama](https://ollama.com), then run `ollama pull qwen2.5vl:7b`. Any newer open model works too; pick it under Settings → Find models.
  - **Any OpenAI-compatible server**: LM Studio, OpenRouter (including its free models), Groq or your own server.
  - **Claude**, with your own Anthropic API key (paid). The default model is `claude-opus-5-5`, with automatic fallback if a request is declined.
  - Keys are stored only in your browser.
- **Claude Code / MCP.** Claude Code can connect to this project and edit posters with you (see below).
- **Publish.** Download a content pack and deploy it (see below).

### Gifts

1. In the creator, choose **New gift** and add your video (up to 60 s and 24 MB) and a message.
2. Choose **Make gift card**. The app prints the video's first frame inside a unique frame, with your message. When someone points a phone at the card, the video plays inside the frame.
3. Share the **private gift link**. It opens only that gift and is not listed with your posters.
4. For an object, put the link on an NFC tag and stick it on the gift. Chrome on Android can write the tag for you. The receiver taps the tag, then **No card? Open it here** plays the video in the room around them.
5. Publish as usual (content pack, then deploy). Gifts go to `content/gifts/<id>/`.

## How it was verified

Run everything with `npm run check`.

- **Type checks:** the app and the MCP server.
- **Unit tests (`npm test`, 61 tests).** They cover:
  - recipe safety: unknown effects, extra keys, out-of-range values and NaN are rejected;
  - the AI change validator: it can't swap media, invent layers or go out of range;
  - motion presets and hand-drawn paths;
  - the particle simulation and its budget, and beat timing;
  - the video-analysis rules;
  - room orientation maths;
  - tracking-file merging and the MP4 codec check;
  - the sample content.
  - reveal settings, safe bounds and animation timing.
- **MCP test (`npm run test:mcp`).** It talks to the server the way Claude Code does.
- **End-to-end test (`npm run e2e`).** It runs the production build in real Chrome with a fake camera that shows a poster for 6 s, then a wall for 3 s. Covered steps:
  - recognition, the detected moment, video with sound, pause on loss, resume;
  - the seamless Enter and Exit: same camera, the video carries on;
  - the room: drag, Recentre, and Move things (pick up, move, drop);
  - camera release;
  - the creator: tracking build, the real depth model, cut-out, bad files rejected;
  - 3D drag and scroll-for-depth, motion writing, video analysis, recipe validation;
  - room placement, the AI assistant (via a stand-in AI server), preview, pack download;
  - scanning the draft after a reload.
  - ink/brush replay and pause/resume, the living-paint boundary, and responsive section navigation at 360, 768, 1024 and 1400 px.
  - The run fails on any console error.

**Still needs real phones.** Motion sensors, iPhone Safari, real lighting and glare, and print tests can't be simulated. Test on one Android phone and one iPhone before you rely on it.

## Quick start

Requirements: Node 18 or newer. Python 3 with Pillow is only needed to regenerate the sample content.

```bash
npm install
npm run dev          # http://localhost:5173 (camera works on localhost)
```

Hold a sample poster up to your webcam, or show it on your phone screen. The images are in `public/content/*/poster.png`.

### On your phone

```bash
npm run dev:phone    # HTTPS on your Wi-Fi network
```

1. Open the `Network: https://…` address on the phone, on the same Wi-Fi.
2. Accept the self-signed certificate warning. Phones only allow the camera over HTTPS.
3. Scan a printed sample poster.

URL options:

- `?debug`: shows the particle count.
- `?tier=low` or `?tier=high`: forces the performance tier.
- `?minCF=0.0005&beta=10`: tunes tracking smoothing.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` / `dev:phone` | Development server (phone variant uses HTTPS on your network) |
| `npm run build` | Type-check and build to `dist/` |
| `npm test` | Unit tests |
| `npm run test:mcp` | MCP server test |
| `npm run e2e` | Browser test (after `npm run build`). Uses your installed Chrome or Edge; `CHROME_PATH` picks another. |
| `npm run check` | All of the above |
| `npm run sample` | Regenerate the sample posters, videos, layers, icons and tracking file |
| `npm run deploy` | Build and update the existing ARX Cloudflare Worker |
| `npm run mcp` | Start the MCP server by hand (Claude Code starts it for you) |

## Deploy ARX (Cloudflare Workers static assets)

1. Use the owner's existing Cloudflare account. `wrangler.jsonc` explicitly targets the existing `arx` Worker in Kethan's account, not a new Pages project.
2. Run `npx wrangler login` once. It opens your browser to sign in.
3. Run `npm run deploy`. This updates `https://arx.kethanartzz.workers.dev`. Creator is at `/creator`; public visitors start at `/`.

The deploy command builds `dist` and uploads static assets only, retaining dashboard variables. It does not provision or modify R2, D1 or authentication. Confirm the account and Worker before deploying a fork. Browser-local drafts are not uploaded automatically: export the intended content pack first. Creator is unlisted, not access-controlled.

After deployment, run `node scripts/deployment-smoke.mjs` to check live routes, exact build hashes, public image matching/readiness and creator Undo in an isolated Chrome profile. The test uses a fake camera and does not publish or delete projects. Creator rewrites intentionally point to `/`, not `/index.html`: the latter is canonicalized to `/` by Workers, which would lose the creator URL.

Notes:

- The free plan allows files up to 25 MiB each. The 15 MB video limit stays under that. The build stops with a clear message if any built file is too big, and it leaves out the unused 27 MB AI runtime file (the depth model's runtime loads from the free jsDelivr CDN instead).
- `public/_headers` sets caching (a new manifest is always picked up) and camera/motion permissions.
- The deployed site is HTTPS, so phones can use the camera.
- The free AI assistant (Ollama) runs on the creator's own computer. To use it from the deployed site, start Ollama with `OLLAMA_ORIGINS=https://arx.kethanartzz.workers.dev`.

## Publishing posters

1. Make posters in the Creator. They are saved in that browser. Test them with **Scan my drafts**.
2. Click **Download content pack** and unzip it into `public/`, replacing `public/content/`.
3. Run `npm run deploy`.

Tracking data is built once per poster when its image is uploaded. The pack joins those entries, so adding a poster never recompiles the others.

## Claude Code and other MCP clients

This folder includes `.mcp.json`, so Claude Code started here offers the `poster-ar` server automatically. To add it by hand, run:

```bash
claude mcp add poster-ar -- node node_modules/tsx/dist/cli.mjs scripts/mcp-server.ts
```

Tools:

| Tool | What it does |
|---|---|
| `get_guide` | Units, ranges and the effect library |
| `list_posters` | Lists the published posters |
| `get_poster` | Shows one poster's editable state |
| `validate_recipe` | Checks a recipe without saving it |
| `edit_poster` | Saves effects, layer and room changes |

Edits go to `public/content/manifest.json`, with a `.bak` copy kept, after the same checks as the in-app assistant. Media files can't be changed through it. Reload the scanner to see the changes. Use `--content <folder>` to edit another content folder.

## How it is built

| Part | Choice | Where |
|---|---|---|
| Site | React + Vite, PWA manifest (installable) | `src/main.tsx`, `src/App.tsx` |
| Poster tracking | MindAR 1.2.5 core controller, pinned, with our own thin wrapper so the tracker stays replaceable | `src/ar/` |
| Poster content | Video plane (flat or 3D relief), depth layers, effects and the detect moment. The same code runs the phone and the editor preview. | `src/scene/` |
| Effects | Recipe schema, particle simulation (tested), streak and smoke sprites, lit 3D instanced drops, GPU wet-paint fluid | `src/effects/` |
| Room | three.js over the camera feed, motion sensors, Recentre, Move things | `src/room/` |
| Analysis | Free in-browser video/audio analysis, rule-based recipes, depth and cut-out | `src/analysis/` |
| AI | Provider calls (Ollama, OpenAI-compatible, Claude SDK) and the shared change validator | `src/ai/` |
| MCP | Dependency-free stdio JSON-RPC server | `scripts/mcp-server.ts` |
| Content | Schemas, loader, drafts (IndexedDB), tracking files, upload checks, pack export | `src/content/` |

**Units.** Positions are in poster widths: 1 is the poster's width, measured from its centre. x points right, y up and z towards the viewer. Room items use degrees and metres around the viewer.

**Effect types.**

- **Available:** `embers`, `smoke`, `elastic`, `droplets`, `paint`.
- **Planned:** sparks, dust, rain, ribbons, shards, light-burst, shockwave. These are rejected until they are built.

**Safety.** Recipes and AI output are data only. They are never code, and they are strictly validated before anything applies.

## Known limits and next steps

- **What can trigger it.** Image tracking recognises flat printed images: posters, photos and paintings. A physical 3D object can't be the trigger, but a printed photo of it can.
- **Tracking file size.** It is about 700 KB per poster, so 50 posters would be about 35 MB to download. Phase 1's load-time and memory measurement still needs doing, and its result decides when Phase 6 (server-side recognition) starts.
- **Room orientation.** In the room, items hold their direction but are not pinned to real walls. Walking around items needs WebXR (Phase 5, Android only).
- **Depth on moving video.** Depth and cut-outs come from the still poster image. If the video moves the subject a lot, keep 3D strength low.
- **Not built yet:**
  - sign-in and accounts, and the Workers/D1/R2 API (Phase 4) — until then, publishing is the content pack;
  - moderation;
  - WebXR walking mode;
  - server-side recognition.

## Costs and licences

Runtime libraries, all free to use:

- three.js (MIT)
- MindAR (MIT)
- React (MIT)
- zod (MIT)
- fflate (MIT)
- @msgpack/msgpack (ISC)
- transformers.js (Apache-2.0) with Depth Anything V2 Small (Apache-2.0)
- @anthropic-ai/sdk (MIT)

**Paid only if you choose it:** the Claude assistant, on your own API key. The Ollama and OpenRouter free-model routes cost nothing.

Development tools such as Vite, Vitest, Puppeteer, tsx and ffmpeg-static stay on your computer and are not shipped to viewers. The sample posters, videos and sounds were generated by `scripts/make_sample.py`, so they are original and free to use.

`stubs/canvas` is an empty stand-in for a Node-only MindAR dependency that needs native compilers to install. The browser never uses it.

## Public and creator entry

The public home starts with **Scan image** or **Upload image**. Both find an existing saved experience; uploading does not create or change one. The experience opens only after matching and media preparation. **Home** closes it and releases its camera/media.

Website entries are separate: `/` is public, `/creator` opens Creator and `/creator/gallery` opens gallery authoring. `/cretor` is also accepted as a spelling alias. Creator is not advertised in public navigation, but anyone with its URL can open it; this is not authentication. Old `#/editor` links still work. Cloudflare Pages rewrites are provided in `public/_redirects`, and the document base keeps assets/media working on nested routes. The displayed “Gallery” name is provisional.
