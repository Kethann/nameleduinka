# Mountain lake photo demo

Real photograph: **Lake Near Mountains**, Marlon Martinez, taken in Banff, Canada.
Source: https://www.pexels.com/photo/lake-near-mountains-1494708/
License: https://www.pexels.com/license/
Retrieved 2026-12-02. The bundled JPEG is resized to 800 x 1000.

`motion.mp4` is an eight-second silent zoom animation made from that photograph,
not original filmed footage. The app adds the ink border and forward lift live.
No AI-generated scenery is included. `depth.png` is an estimated relief map made
locally with Depth Anything V2 Small (onnx-community/depth-anything-v2-small,
Apache-2.0), not measured scene geometry. Relief is intentionally subtle because
the video moves while the map comes from the original still.

`target.mind` is the image-recognition target compiled from `picture.jpg`.
Rebuild the clip, target and depth with `node scripts/build-photo-demo.mjs`.
Building the depth map downloads the free model; importing the finished demo
does not download or run it.

Use this as an app demonstration; do not sell unaltered prints or redistribute
the photograph as stock imagery. The photographer does not endorse this app.
