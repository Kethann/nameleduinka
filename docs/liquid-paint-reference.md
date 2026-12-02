# Liquid paint reference: adaptation notes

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
