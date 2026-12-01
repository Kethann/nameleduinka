"""
Generate free, original sample content for testing: 3 posters, their videos
(first frame = the print), transparent layers, room images and a manifest.
Also writes a fake-camera clip used by the automated browser test.

Run from the project root:  python scripts/make_sample.py
Needs Pillow (pip install pillow) and the ffmpeg-static npm package.
"""
import json
import math
import os
import random
import shutil
import subprocess
import sys

from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "public", "content")
E2E = os.path.join(ROOT, ".e2e")
W, H = 600, 900  # poster, 2:3
VW, VH = 480, 720  # video, same shape
FPS = 24
SECONDS = 8


def ffmpeg_path():
    out = subprocess.check_output(["node", "-p", "require('ffmpeg-static')"], cwd=ROOT, text=True).strip()
    if not out or not os.path.exists(out):
        sys.exit("ffmpeg-static not found. Run npm install first.")
    return out


FFMPEG = ffmpeg_path()


def font(size):
    for name in ["arialbd.ttf", "Arial Bold.ttf", "DejaVuSans-Bold.ttf", "arial.ttf"]:
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            pass
    return ImageFont.load_default(size)


THEMES = [
    {"id": "ember-night", "title": "Ember Night", "bg": (24, 10, 8), "cols": [(255, 140, 40), (220, 60, 20), (255, 220, 120), (120, 20, 10)], "seed": 11},
    {"id": "ocean-pulse", "title": "Ocean Pulse", "bg": (6, 18, 36), "cols": [(40, 160, 255), (20, 220, 200), (200, 240, 255), (10, 60, 140)], "seed": 22},
    {"id": "neon-garden", "title": "Neon Garden", "bg": (14, 6, 26), "cols": [(200, 60, 255), (80, 255, 120), (255, 80, 180), (255, 240, 90)], "seed": 33},
]


def make_poster(t):
    """Detailed, high-contrast art: lots of corners and texture for reliable tracking."""
    rnd = random.Random(t["seed"])
    img = Image.new("RGB", (W, H), t["bg"])
    d = ImageDraw.Draw(img)
    for _ in range(260):
        c = rnd.choice(t["cols"])
        x, y = rnd.randrange(W), rnd.randrange(H)
        s = rnd.randrange(8, 70)
        kind = rnd.random()
        if kind < 0.35:
            d.rectangle([x, y, x + s, y + s * rnd.uniform(0.3, 1.5)], outline=c, width=rnd.choice([2, 3, 4]))
        elif kind < 0.6:
            d.ellipse([x, y, x + s, y + s], fill=c if rnd.random() < 0.4 else None, outline=c, width=3)
        elif kind < 0.85:
            pts = [(x + rnd.randrange(-s, s), y + rnd.randrange(-s, s)) for _ in range(3)]
            d.polygon(pts, fill=c)
        else:
            d.line([x, y, x + rnd.randrange(-120, 120), y + rnd.randrange(-120, 120)], fill=c, width=3)
    # Checker strip and barcode-like bands add strong corners.
    for i in range(0, W, 20):
        if (i // 20) % 2 == 0:
            d.rectangle([i, H - 120, i + 19, H - 100], fill=(240, 240, 240))
    for i in range(40):
        x = 30 + i * 13
        d.rectangle([x, 40, x + rnd.choice([3, 5, 8]), 90], fill=(235, 235, 235))
    f = font(64)
    d.text((W / 2, H * 0.47), t["title"].upper(), font=f, anchor="mm", fill=(255, 255, 255), stroke_width=4, stroke_fill=(0, 0, 0))
    d.text((W / 2, H - 60), "SCAN ME · POSTER AR", font=font(26), anchor="mm", fill=(230, 230, 230))
    return img


def make_video(t, poster, path):
    """First and last frames equal the print, so the loop is seamless and the start matches the poster."""
    base = poster.resize((VW, VH), Image.LANCZOS)
    proc = subprocess.Popen(
        [
            FFMPEG, "-y", "-loglevel", "error",
            "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{VW}x{VH}", "-r", str(FPS), "-i", "-",
            "-f", "lavfi", "-t", str(SECONDS), "-i",
            # A kick on every whole second (the recipe's beats) plus a soft tone.
            "aevalsrc=0.55*sin(2*PI*58*t)*exp(-9*mod(t\\,1))+0.12*sin(2*PI*440*t)*exp(-4*mod(t\\,0.5)):s=44100",
            "-c:v", "libx264", "-profile:v", "main", "-pix_fmt", "yuv420p", "-crf", "26", "-g", str(FPS),
            "-c:a", "aac", "-b:a", "96k", "-shortest", "-movflags", "+faststart", path,
        ],
        stdin=subprocess.PIPE,
    )
    frames = FPS * SECONDS
    rnd = random.Random(t["seed"] + 1)
    orbs = [(rnd.uniform(0, VW), rnd.uniform(0, VH), rnd.uniform(20, 60), rnd.choice(t["cols"])) for _ in range(14)]
    for i in range(frames):
        p = i / frames
        strength = math.sin(math.pi * p) ** 2  # 0 at start and end
        frame = base.copy()
        if strength > 0.001:
            over = Image.new("RGBA", (VW, VH), (0, 0, 0, 0))
            od = ImageDraw.Draw(over)
            # Sweeping light band.
            y = (p * 2 % 1) * (VH + 200) - 100
            od.rectangle([0, y - 40, VW, y + 40], fill=(255, 255, 255, int(70 * strength)))
            # Orbiting glow orbs.
            for k, (ox, oy, r, c) in enumerate(orbs):
                a = p * math.tau * (1 + k % 3) + k
                cx = ox + math.cos(a) * 60
                cy = oy + math.sin(a) * 60
                od.ellipse([cx - r, cy - r, cx + r, cy + r], fill=c + (int(150 * strength),))
            # Beat flash on whole seconds.
            sec = (i / FPS) % 1
            flash = math.exp(-10 * sec) * strength
            od.rectangle([0, 0, VW, VH], fill=t["cols"][0] + (int(90 * flash),))
            over = over.filter(ImageFilter.GaussianBlur(3))
            frame = Image.alpha_composite(frame.convert("RGBA"), over).convert("RGB")
        proc.stdin.write(frame.tobytes())
    proc.stdin.close()
    if proc.wait() != 0:
        sys.exit("ffmpeg failed while encoding " + path)


def star(size, color):
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    c = size / 2
    pts = []
    for k in range(10):
        r = c * (0.95 if k % 2 == 0 else 0.4)
        a = -math.pi / 2 + k * math.pi / 5
        pts.append((c + r * math.cos(a), c + r * math.sin(a)))
    glow = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    ImageDraw.Draw(glow).polygon(pts, fill=color + (200,))
    img.alpha_composite(glow.filter(ImageFilter.GaussianBlur(size / 18)))
    d.polygon(pts, fill=color + (255,), outline=(255, 255, 255, 255))
    return img


def badge(text, color):
    f = font(54)
    img = Image.new("RGBA", (520, 130), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([4, 4, 516, 126], radius=60, fill=(10, 10, 14, 215), outline=color + (255,), width=6)
    d.text((260, 66), text, font=f, anchor="mm", fill=(255, 255, 255, 255))
    return img


def frame_layer(color):
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    for k in range(4):
        d.rounded_rectangle([10 + k * 9, 10 + k * 9, W - 10 - k * 9, H - 10 - k * 9], radius=30, outline=color + (255 - k * 55,), width=4)
    return img


def card(text, color, seed):
    rnd = random.Random(seed)
    img = Image.new("RGBA", (640, 400), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([0, 0, 639, 399], radius=36, fill=(12, 14, 20, 225), outline=color + (255,), width=6)
    for _ in range(30):
        x, y, r = rnd.randrange(40, 600), rnd.randrange(40, 300), rnd.randrange(4, 22)
        d.ellipse([x - r, y - r, x + r, y + r], fill=color + (rnd.randrange(60, 200),))
    d.text((320, 340), text, font=font(44), anchor="mm", fill=(255, 255, 255, 255))
    return img


SAMPLE_RECIPE = {
    "version": 1,
    "beats": [1, 2, 3, 4, 5, 6, 7],
    "effects": [
        {
            "id": "embers-burst", "type": "embers", "time": {"start": 3, "end": 7.5},
            "origin": {"u": 0.5, "v": 0.62},
            "spread": {"direction": [0, 0.6, 1], "cone": 35, "distance": 1.6, "depth": 1},
            "look": {"colors": ["#fff3b0", "#ff9a1f", "#d9310b", "#3a0a00"], "size": 0.018, "rate": 90, "glow": 0.9, "opacity": 1},
            "physics": {"speed": 0.55, "gravity": -0.05, "drag": 0.6, "turbulence": 0.6, "elasticity": 0, "lifetime": 2.4},
            "audio": {"sizeBoost": 0.6, "speedBoost": 0.4, "burst": 25},
        },
        {
            "id": "smoke-rise", "type": "smoke", "time": {"start": 3.5, "end": 8},
            "origin": {"u": 0.5, "v": 0.55},
            "spread": {"direction": [0, 1, 0.3], "cone": 25, "distance": 1.2, "depth": 0.6},
            "look": {"colors": ["#4a4744", "#1e1d1c"], "size": 0.09, "rate": 7, "glow": 0, "opacity": 0.2},
            "physics": {"speed": 0.12, "gravity": -0.08, "drag": 0.4, "turbulence": 0.25, "elasticity": 0, "lifetime": 3.5},
            "audio": {"sizeBoost": 0, "speedBoost": 0, "burst": 0},
        },
        {
            "id": "paint-swirl", "type": "paint", "time": {"start": 2.6, "end": 6.5},
            "origin": {"u": 0.5, "v": 0.5},
            "spread": {"direction": [0.3, 1, 0], "cone": 120, "distance": 1, "depth": 1},
            "look": {"colors": ["#ff7a18", "#ffd23f", "#d7263d"], "size": 0.07, "rate": 6, "glow": 0, "opacity": 0.35},
            "physics": {"speed": 0.9, "gravity": 0.4, "drag": 1.2, "turbulence": 1.2, "elasticity": 0, "lifetime": 2.5},
            "audio": {"sizeBoost": 0.5, "speedBoost": 0.6, "burst": 3},
        },
        {
            "id": "paint-drops", "type": "droplets", "time": {"start": 3, "end": 6},
            "origin": {"u": 0.5, "v": 0.48},
            "spread": {"direction": [0, 0.8, 1], "cone": 50, "distance": 2, "depth": 1},
            "look": {"colors": ["#ffb000", "#ff5a1f", "#b3001b"], "size": 0.035, "rate": 10, "glow": 0, "opacity": 1},
            "physics": {"speed": 0.9, "gravity": 1.6, "drag": 0.2, "turbulence": 0.1, "elasticity": 0.25, "lifetime": 2.2},
            "audio": {"sizeBoost": 0.3, "speedBoost": 0.5, "burst": 8},
        },
        {
            "id": "bouncy-drops", "type": "elastic", "time": {"start": 0.5, "end": 3},
            "origin": {"u": 0.5, "v": 0.2},
            "spread": {"direction": [0, 0.4, 1], "cone": 40, "distance": 2, "depth": 0.8},
            "look": {"colors": ["#7df9ff", "#3c6dff"], "size": 0.03, "rate": 14, "glow": 0.3, "opacity": 1},
            "physics": {"speed": 0.6, "gravity": 1.4, "drag": 0.1, "turbulence": 0, "elasticity": 0.65, "lifetime": 3},
            "audio": {"sizeBoost": 0.3, "speedBoost": 0, "burst": 4},
        },
    ],
}

OCEAN_RECIPE = {
    "version": 1,
    "beats": [1, 2, 3, 4, 5, 6, 7],
    "effects": [
        {
            "id": "bubbles", "type": "elastic", "time": {"start": 0.2, "end": 7.8},
            "origin": {"u": 0.5, "v": 0.85},
            "spread": {"direction": [0, 1, 0.6], "cone": 30, "distance": 1.4, "depth": 0.7},
            "look": {"colors": ["#c8f4ff", "#3fa9ff"], "size": 0.025, "rate": 8, "glow": 0.6, "opacity": 0.9},
            "physics": {"speed": 0.3, "gravity": -0.15, "drag": 0.3, "turbulence": 0.4, "elasticity": 0.5, "lifetime": 4},
            "audio": {"sizeBoost": 0.5, "speedBoost": 0.2, "burst": 6},
        }
    ],
}


NEON_RECIPE = {
    "version": 1,
    "beats": [1, 2, 3, 4, 5, 6, 7],
    "effects": [
        {
            # Opacity 0: no new colour, the artwork itself flows like wet paint.
            "id": "living-paint", "type": "paint", "time": {"start": 1, "end": 7},
            "origin": {"u": 0.5, "v": 0.45},
            "spread": {"direction": [1, 0.2, 0], "cone": 180, "distance": 1, "depth": 0.8},
            "look": {"colors": ["#ff50b4"], "size": 0.09, "rate": 3, "glow": 0, "opacity": 0},
            "physics": {"speed": 0.7, "gravity": 0.2, "drag": 0.9, "turbulence": 1.6, "elasticity": 0, "lifetime": 2},
            "audio": {"sizeBoost": 0.4, "speedBoost": 0.5, "burst": 2},
        },
        {
            "id": "neon-embers", "type": "embers", "time": {"start": 1, "end": 7.5},
            "origin": {"u": 0.5, "v": 0.47},
            "spread": {"direction": [0, 0.5, 1], "cone": 60, "distance": 1.5, "depth": 1},
            "look": {"colors": ["#ffffff", "#ff50b4", "#7a3cff", "#120020"], "size": 0.014, "rate": 40, "glow": 1, "opacity": 1},
            "physics": {"speed": 0.45, "gravity": -0.05, "drag": 0.5, "turbulence": 0.8, "elasticity": 0, "lifetime": 2.2},
            "audio": {"sizeBoost": 0.5, "speedBoost": 0.4, "burst": 15},
        },
    ],
}


def main():
    if os.path.isdir(OUT):
        shutil.rmtree(OUT)
    os.makedirs(OUT)
    os.makedirs(E2E, exist_ok=True)
    posters = []
    for n, t in enumerate(THEMES):
        pid = t["id"]
        folder = os.path.join(OUT, pid)
        os.makedirs(folder)
        poster = make_poster(t)
        poster.save(os.path.join(folder, "poster.png"), optimize=True)
        make_video(t, poster, os.path.join(folder, "video.mp4"))
        c0 = t["cols"][0]
        c2 = t["cols"][2]
        star(256, c2).save(os.path.join(folder, "star.png"))
        badge(t["title"], c0).save(os.path.join(folder, "badge.png"))
        frame_layer(c0).save(os.path.join(folder, "frame.png"))
        for k in range(4):
            card(f"{t['title']} · {k + 1}", t["cols"][k % 4], t["seed"] * 10 + k).save(os.path.join(folder, f"card{k + 1}.png"))

        layers = [
            # Three depths: behind, on, and in front of the poster (Phase 0 parallax test).
            {"id": "frame", "kind": "image", "src": f"{pid}/frame.png", "x": 0, "y": 0, "z": -0.15, "width": 1.12, "opacity": 0.9,
             "motion": {"preset": "fade", "start": 0, "duration": 4, "loop": True, "amount": 0.5}},
            {"id": "badge", "kind": "image", "src": f"{pid}/badge.png", "x": 0, "y": -0.55, "z": 0.12, "width": 0.7,
             "motion": {"preset": "flyIn", "start": 0.5, "duration": 1.5, "loop": False, "amount": 0.25}},
            {"id": "star", "kind": "image", "src": f"{pid}/star.png", "x": 0.32, "y": 0.5, "z": 0.35, "width": 0.22, "rotation": 12,
             "motion": {"preset": "float", "start": 0, "duration": 3, "loop": True, "amount": 0.04}},
        ]
        items = [
            {"id": "main-video", "kind": "video", "src": f"{pid}/video.mp4", "azimuth": 0, "elevation": 5, "distance": 3, "width": 1.6, "sound": True},
            {"id": "card1", "kind": "image", "src": f"{pid}/card1.png", "azimuth": 70, "elevation": 0, "distance": 3, "width": 1.8,
             "motion": {"preset": "float", "duration": 4, "amount": 0.08}},
            {"id": "card2", "kind": "image", "src": f"{pid}/card2.png", "azimuth": -70, "elevation": 0, "distance": 3, "width": 1.8,
             "motion": {"preset": "drift", "duration": 6, "amount": 0.15}},
            {"id": "card3", "kind": "image", "src": f"{pid}/card3.png", "azimuth": 145, "elevation": 10, "distance": 3.5, "width": 2},
            {"id": "card4", "kind": "image", "src": f"{pid}/card4.png", "azimuth": -145, "elevation": -5, "distance": 3.5, "width": 2,
             "motion": {"preset": "scale", "duration": 3, "amount": 0.05}},
            {"id": "sky-star", "kind": "image", "src": f"{pid}/star.png", "azimuth": 20, "elevation": 45, "distance": 4, "width": 0.8,
             "motion": {"preset": "float", "duration": 5, "amount": 0.2}},
        ]
        entry = {
            "id": pid,
            "title": t["title"],
            "image": f"{pid}/poster.png",
            "aspect": H / W,
            "video": {"src": f"{pid}/video.mp4", "loop": True},
            "layers": layers,
            "room": {"items": items},
        }
        if n == 0:
            entry["recipe"] = SAMPLE_RECIPE
        elif n == 1:
            entry["recipe"] = OCEAN_RECIPE
        else:
            entry["recipe"] = NEON_RECIPE
        posters.append(entry)
        print("made", pid)

    manifest = {"version": 1, "targets": "targets.mind", "posters": posters}
    with open(os.path.join(OUT, "manifest.json"), "w", encoding="utf8") as f:
        json.dump(manifest, f, indent=2)

    make_fake_camera()
    make_icons()
    print("done")


def wall(seed):
    rnd = random.Random(seed)
    img = Image.new("RGB", (640, 480), (128, 124, 118))
    d = ImageDraw.Draw(img)
    for _ in range(4000):
        x, y = rnd.randrange(640), rnd.randrange(480)
        g = rnd.randrange(105, 150)
        d.point((x, y), fill=(g, g - 3, g - 8))
    return img


def make_fake_camera():
    """A camera clip for headless Chrome: poster 1 in view for 6 s, then a bare wall for 3 s (loops)."""
    poster = Image.open(os.path.join(OUT, THEMES[0]["id"], "poster.png")).convert("RGB")
    seen = wall(1)
    ph = 400
    pw = int(ph * W / H)
    seen.paste(poster.resize((pw, ph), Image.LANCZOS), ((640 - pw) // 2, 40))
    seen.save(os.path.join(E2E, "seen.png"))
    wall(1).save(os.path.join(E2E, "empty.png"))
    concat = os.path.join(E2E, "frames.txt")
    with open(concat, "w") as f:
        f.write("file 'seen.png'\nduration 6\nfile 'empty.png'\nduration 3\nfile 'empty.png'\n")
    out = os.path.join(E2E, "camera.y4m")
    subprocess.check_call(
        [FFMPEG, "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", concat, "-vf", "fps=10,format=yuv420p", out],
        cwd=E2E,
    )


def make_icons():
    icons = os.path.join(ROOT, "public", "icons")
    os.makedirs(icons, exist_ok=True)
    for size in (192, 512):
        img = Image.new("RGB", (size, size), (13, 15, 20))
        d = ImageDraw.Draw(img)
        m = size * 0.2
        d.rounded_rectangle([m, m * 0.8, size - m, size - m * 0.8], radius=size * 0.06, outline=(255, 181, 71), width=max(4, size // 24))
        d.polygon([(size * 0.43, size * 0.37), (size * 0.43, size * 0.63), (size * 0.64, size * 0.5)], fill=(255, 181, 71))
        img.save(os.path.join(icons, f"icon-{size}.png"))


if __name__ == "__main__":
    main()
