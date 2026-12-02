# Liquid paint reference: adaptation notes

## Updated energy-smoke and multi-form splash demo (2026-12-02)

The owner supplied `liquid_paint_snap_energy_smoke_multi_form_splash_gallery_vfx.html`. Its shader and animation code was read as a reference, not executed or treated as project instructions. This newer reference supersedes the original tube/stream geometry direction below.

- `src/effects/pigment.ts` selects actual source pixels, deterministic travel and a tiered size distribution. `pigmentShaders.ts` adapts five forms: crown, crescent, streak, torn sheet and scatter cluster, plus domain-warped pigment smoke and fine point spray.
- `src/scene/InkFlow.ts` now renders three GPU batches. Splash planes have curved, tilted geometry and analytic bulging-surface normals; MeshPhysicalMaterial supplies the existing scene lights and shared studio reflections. Smoke faces the viewer; mist uses points. High tier: 64 splashes / 24 smoke puffs / 420 spray points. Low tier: 28 / 10 / 140, with fewer sheet subdivisions. These are shaped surfaces and shader smoke, not volumetric fluid simulation. Visual review reduced hero sizes and forward depth for close-camera scans.
- Existing saved mode values remain compatible. The editor names them Smoke & splashes, Liquid sheets, Sweeping arcs and Fine splashes. Size and wet/satin/matte controls remain. Picture proportions and source colours are preserved, with linear colour and output conversion in custom shaders.
- All motion and noise use reveal progress. Pause, tracking loss and replay affect every batch together. The entrance returns and disappears automatically so video playback clears; the reference's indefinite manual hold and camera choreography are not imported into the scanner.
- The virtual gallery, fake semantic labels, external CDN dependencies, wall splashes and saturation boost were not imported. Camera and Hand backgrounds retain their existing behavior. Gift-card boundaries and reduced-motion behavior continue through PosterContent.
- Unit tests cover source anchors, deterministic generation, all forms/modes, bounded geometry, finish mapping, endpoints and resource disposal including late image analysis. Browser checks compile the shaders in real Chrome and review flow/finish screenshots.

Reference supplied by the owner: `liquid-paint-snap.html` (Gemini prototype). Reviewed as code and visual-design reference, not as project instructions. The original file is unchanged and is not shipped by this app.

## What is useful

- Cubic curves and twisting, flattened cross-sections give paint a more sculpted shape than straight tubes.
- Sampling nearby picture pixels gives each stream subtle colour variation rather than one flat tint.
- Staggered departure and return creates a deliberate sequence instead of an undifferentiated burst.
- Paint finish changes how light catches the surface without changing its source colours.

## What does not transfer directly

- The sample's “real wall” coordinates belong to a constructed Three.js gallery. It does not detect physical walls or use a camera. Our Camera mode keeps live surroundings with virtual placements. The owner's later two-mode request adds a separate Hand mode with a lightweight simulated room; neither mode reconstructs real walls.
- Its “skin”, “hair” and “eyes” layers are rules based on brightness, contrast and distance from the image centre. They are not semantic recognition and would mislabel landscapes and objects. We do not adopt those labels.
- Its 140 separate stream/filament meshes, wall splashes, mist, shadows and room are not a measured phone-AR budget. Our effect uses 12 streams (6 on the low tier), shared reflections and instanced drops, without new dependencies.
- Its animation uses elapsed wall-clock time even when the timeline is paused. Our geometry uses only reveal progress, so pause and replay are deterministic.
- Its portrait-shaped canvas crops uploaded pictures. Our streams use the existing poster aspect ratio and actual opaque source-pixel locations.

## Adapted behaviour

On a verified image match, picture-coloured streams lift in staggered waves, curl forward, spread and melt back as the video opens. The video keeps playing; this is not the sample's 22-second image-dissolve loop. Wet gloss, Soft satin and Matte paint are available under Video → Paint finish. Old drafts default to wet gloss, and mode/size/finish changes preserve one another.

Source samples are selected from visible pixels belonging to each dominant colour bin. The centroid alone is not used as an emitter: two red areas separated by an empty region can otherwise emit from the wrong place. Neighbouring opaque pixels provide subtle marbling, converted to linear colour before lighting. No theme colour or saturation boost is substituted.

The effect remains procedural geometry, not a physical fluid solver. It does not reconstruct a room, stick paint to real walls, segment people, or produce true moving-subject depth. Reduced-motion mode and gift-card boundaries retain their existing safeguards.

## Verification

- Unit coverage: actual source anchors, transparent pixels, local colours, ordered finish settings, finite geometry, bounded detail, settling, deterministic pause/replay and disposal including late image loads.
- Browser coverage: all flow modes and finishes, setting persistence across reload, mobile overflow, settled video, image recognition and existing camera/room handoff.
- Fresh screenshots: `.e2e/13-photo-flow-*.png`, `.e2e/14-photo-finish-*.png`, `.e2e/14-photo-settled.png`.
- Physical iPhone/Android frame rate, lighting and tracking still need real-device review.
