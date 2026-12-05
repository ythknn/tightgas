"""Cuts the recording into the 90-second demo: timing, camera, overlays, voice and sound effects.

Usage:
  python3 video/build.py <workDir> sheet <out.jpg> <t1> <t2> ...  # contact sheet of output times, for checking
  python3 video/build.py <workDir> timeline              # print the cut list, voice and sound cues
  python3 video/build.py <workDir> render                # write <workDir>/out/tightgas-demo.mp4
  python3 video/build.py <workDir> audio                 # remix the sound only, keep the rendered picture

<workDir> holds rec3/ (from record.mjs), vo/vo01..12.mp3, sfx/*.wav (from sfx.py) and the
layer-*.png files (from render.mjs).
"""

import bisect
import json
import subprocess
import sys
import wave
from pathlib import Path

import numpy as np
from PIL import Image

WORK = Path(sys.argv[1])
REC = WORK / "rec3"
FPS = 30
DUR = 90.0
W, H = 1920, 1080
VW, VH = 1280, 720  # the recorded viewport, in CSS pixels
SR = 48_000

log = json.loads((REC / "log.json").read_text())
DSF = Image.open(REC / "frames" / "000000.jpg").width / VW
frame_t = [f["t"] for f in log["frames"]]
marks = {}
for m in log["marks"]:
    marks.setdefault(m["name"], m["t"])


def mk(name):
    return marks[name]


HERO_FROM = max(frame_t[0], mk("hero") - 0.12)

# ---- The cut: (name, source start, source end, speed). Speed 0 holds the start frame for `end` seconds.
CUT = [
    # The home page gets 4.7 s whatever the recording's pace, so the first line fits before the story opens.
    ("hero", HERO_FROM, mk("click:story"), (mk("click:story") - HERO_FROM) / 4.7),
    ("intro", mk("click:story"), mk("click:story") + 2.03, 1.0),
    ("unused", mk("slide:unused"), mk("slide:unused") + 2.94, 1.0),
    ("inflate", mk("slide:inflate"), mk("slide:pack") - 0.06, 0.6),
    ("pack", mk("slide:pack"), mk("tear:start") - 0.06, 1.3),
    ("tear", mk("tear:start") - 0.06, mk("deck"), 1.0),
    ("card1", mk("deck"), mk("click:card1"), 0.8),
    ("cards", mk("click:card1"), mk("click:card3") + 0.45, 1.4),
    ("why", mk("slide:why"), mk("slide:twist"), 0.9),
    ("twist", mk("slide:twist"), mk("slide:summary"), 1.0),
    ("summary", mk("slide:summary"), mk("slide:summary") + 2.1, 1.0),
    ("close", mk("slide:summary") + 2.1, mk("limits") + 1.05, 1.3),
    ("limits", mk("limits") + 1.05, mk("limits") + 3.45, 0.62),
    ("ask_normal", mk("limits") + 3.45, mk("click:normal") + 0.06, 1.45),
    ("send_normal", mk("click:normal") + 0.06, mk("done:normal"), 1.0),
    ("done_normal", mk("done:normal"), mk("click:next:normal") + 0.06, 1.0),
    ("ask_guarded", mk("click:next:normal") + 0.06, mk("click:guarded") + 0.06, 1.3),
    ("send_guarded", mk("click:guarded") + 0.06, mk("done:guarded"), 1.0),
    ("done_guarded", mk("done:guarded"), mk("click:next:guarded") + 0.06, 1.0),
    ("ask_refund", mk("click:next:guarded") + 0.06, mk("click:refund") + 0.06, 1.2),
    ("send_refund", mk("click:refund") + 0.06, mk("done:refund"), 1.0),
    ("done_refund", mk("done:refund"), mk("click:next:refund") + 0.06, 1.0),
    ("verdict", mk("click:next:refund") + 0.06, mk("click:receipts") - 0.83, 1.0),
    ("to_receipts", mk("click:receipts") - 0.83, mk("print:receipt refund") - 0.09, 1.5),
    ("printing", mk("print:receipt refund") - 0.09, frame_t[-1], 1.0),
]

segments = []
T = 0.0
for name, s0, s1, speed in CUT:
    d = (s1 - s0) / speed
    segments.append({"name": name, "s0": s0, "s1": s1, "speed": speed, "T0": T, "T1": T + d})
    T += d
segments.append({"name": "hold", "s0": frame_t[-1], "s1": frame_t[-1], "speed": 0, "T0": T, "T1": DUR})
SEG = {s["name"]: s for s in segments}


def seg(name):
    return SEG[name]["T0"]


def src_at(t):
    for s in segments:
        if s["T0"] <= t < s["T1"]:
            return s["s0"] + (t - s["T0"]) * s["speed"]
    return segments[-1]["s1"]


def at_src(src):
    """Output time where a source moment appears (first appearance)."""
    for s in segments:
        if s["speed"] and s["s0"] <= src <= s["s1"]:
            return s["T0"] + (src - s["s0"]) / s["speed"]
    raise ValueError(f"source {src:.2f} is cut out")


QR_IN = 79.9  # the end card starts sliding in
QR_POP = QR_IN + 0.5
BADGE_ON = seg("limits") + 0.35
BADGE_OFF = seg("to_receipts")

# ---- Camera: (time, centre x, centre y, zoom) in viewport CSS pixels, eased between keys.
FULL = (VW / 2, VH / 2, 1.0)
RESULT = (642, 426, 1.22)  # the result panel and the tour card under it
RECEIPTS = (585, 282, 1.25)  # all three receipts
CAMERA = [
    (0.0, *FULL),
    (seg("hero") + 4.3, 640, 360, 1.035),
    (seg("intro"), *FULL),
    (seg("limits"), *FULL),
    (seg("limits") + 3.6, 640, 330, 1.14),
    (seg("ask_normal") + 0.3, 640, 330, 1.14),
    (seg("ask_normal") + 1.1, *FULL),
    (seg("send_normal"), *FULL),
    (seg("send_normal") + 0.8, *RESULT),
    (seg("ask_guarded"), *RESULT),
    (seg("ask_guarded") + 0.6, *FULL),
    (seg("send_guarded"), *FULL),
    (seg("send_guarded") + 0.8, *RESULT),
    (seg("ask_refund"), *RESULT),
    (seg("ask_refund") + 0.6, *FULL),
    (seg("send_refund"), *FULL),
    (seg("send_refund") + 0.8, *RESULT),
    (seg("verdict"), *RESULT),
    (seg("verdict") + 0.3, *FULL),
    (seg("verdict") + 4.5, 640, 330, 1.05),
    (seg("to_receipts"), *FULL),
    (seg("printing") - 0.2, *FULL),
    (seg("printing") + 0.6, *RECEIPTS),
    (QR_IN + 0.6, 582, 272, 1.31),
]


def ease(x):
    return x * x * (3 - 2 * x)


def camera(t):
    if t <= CAMERA[0][0]:
        return CAMERA[0][1:]
    for (t0, *a), (t1, *b) in zip(CAMERA, CAMERA[1:]):
        if t0 <= t < t1:
            k = ease((t - t0) / (t1 - t0))
            return tuple(x + (y - x) * k for x, y in zip(a, b))
    return CAMERA[-1][1:]


# ---- Pictures.
def frame_index(src):
    return max(0, bisect.bisect_right(frame_t, src) - 1)


_cache = {}


def source(idx):
    if _cache.get("idx") != idx:
        img = Image.open(REC / "frames" / f"{idx:06d}.jpg")
        img.load()
        _cache.update(idx=idx, img=img)
    return _cache["img"]


def shot(t):
    cx, cy, z = camera(t)
    w, h = VW / z, VH / z
    x0 = min(max(cx - w / 2, 0), VW - w)
    y0 = min(max(cy - h / 2, 0), VH - h)
    box = tuple(round(v * DSF, 2) for v in (x0, y0, x0 + w, y0 + h))
    return source(frame_index(src_at(t))).resize((W, H), Image.LANCZOS, box=box)


def layer(name):
    img = Image.open(WORK / f"layer-{name}.png").convert("RGBA")
    return img.crop(img.getbbox()), img.getbbox()


BADGE, _ = layer("badge")
QR_TILE, QR_BOX = layer("qr")
CARD = Image.open(WORK / "layer-card.png").convert("RGB")
VIOLET = Image.new("RGB", (W, H), (91, 63, 217))


def ease_out(x):
    return 1 - (1 - x) ** 3


def ease_back(x, s=1.7):
    x -= 1
    return 1 + x * x * ((s + 1) * x + s)


def with_alpha(img, a):
    r, g, b, al = img.split()
    return Image.merge("RGBA", (r, g, b, al.point(lambda v: int(v * a))))


def end_card(t):
    """The lime card with the QR, popping in after the card lands, then a slow push in."""
    card = CARD.copy()
    k = min(max((t - QR_POP) / 0.45, 0), 1)
    if k > 0:
        s = ease_back(k) * 0.2 + 0.8
        a = min(1, k / 0.45)
        tile = QR_TILE if s == 1 else QR_TILE.resize((round(QR_TILE.width * s), round(QR_TILE.height * s)), Image.BICUBIC)
        cx = (QR_BOX[0] + QR_BOX[2]) / 2
        cy = (QR_BOX[1] + QR_BOX[3]) / 2
        tile = with_alpha(tile, a) if a < 1 else tile
        card.paste(tile, (round(cx - tile.width / 2), round(cy - tile.height / 2)), tile)
    settle = QR_POP + 0.5
    if t > settle:
        z = 1 + 0.03 * (t - settle) / (DUR - settle)
        w, h = W / z, H / z
        card = card.resize((W, H), Image.LANCZOS, box=((W - w) / 2, (H - h) / 2, (W + w) / 2, (H + h) / 2))
    return card


INK = Image.new("RGB", (W, H), (26, 21, 48))


def picture(t):
    p = min(max((t - QR_IN) / 0.6, 0), 1)
    if p >= 1:
        return end_card(t)
    img = shot(t)
    if t < 0.4:
        img = Image.blend(INK, img, ease(t / 0.4))
    # The live badge, top right, while real sends are on screen.
    a = min(max((t - BADGE_ON) / 0.35, 0), 1) * min(max((BADGE_OFF - t) / 0.3, 0), 1)
    if a > 0:
        x = W - 56 - BADGE.width + round((1 - ease_out(a)) * 40)
        img.paste(BADGE, (x, 48), with_alpha(BADGE, a))
    if p > 0:
        # A violet band leads the lime card in from the right.
        pv = ease_out(min(1, p * 1.25))
        pl = ease_out(p)
        img.paste(VIOLET, (round(W * (1 - pv)), 0))
        img.paste(end_card(t), (round(W * (1 - pl)), 0))
    return img


# ---- Sound.
VOICE = [  # (file, where it starts)
    ("vo01", 0.35),
    ("vo02", seg("intro") + 0.35),
    ("vo03", seg("inflate") + 0.75),
    ("vo04", seg("card1") + 0.35),
    ("vo05", seg("why") + 0.1),
    ("vo06", seg("limits") + 0.1),
    ("vo07", seg("send_normal") - 0.2),
    ("vo08", seg("ask_guarded") + 0.4),
    ("vo09", seg("ask_refund")),
    ("vo10", seg("verdict") + 1.0),
    ("vo11", seg("printing") + 0.2),
    ("vo12", QR_IN + 1.0),
]

count_land = 0.3 + 1.1  # the story's count-up: starts with the slide, takes 1.1 s
CUES = [  # (time, effect, level in dB)
    (at_src(mk("click:story")) - 0.07, "click", -24),
    (at_src(mk("click:story")) + 0.02, "swoosh", -19),
    (seg("unused"), "swoosh", -20),
    (seg("unused") + count_land, "pop", -21),
    (seg("inflate"), "swoosh_down", -20),
    (seg("inflate") + count_land / 0.6, "pop", -21),
    (seg("pack"), "swoosh", -20),
    (at_src(mk("tear:start")), "tear", -16),
    (at_src(mk("deck")), "swoosh_soft", -21),
    (at_src(mk("deck")) + 0.25, "pop", -22),
    (at_src(mk("click:card1")), "flick", -21),
    (at_src(mk("click:card2")), "flick", -22),
    (at_src(mk("click:card3")), "flick", -22),
    (seg("why"), "swoosh", -19),
    (seg("twist") - 0.35, "riser", -19),
    (seg("summary"), "swoosh_down", -20),
    (at_src(mk("click:close")) - 0.07, "click", -24),
    (at_src(mk("click:close")) + 0.1, "swoosh_soft", -21),
    (BADGE_ON, "swoosh_soft", -24),
    (at_src(mk("click:try")) - 0.07, "click", -24),
    (at_src(mk("click:normal")) - 0.07, "click", -22),
    (at_src(mk("done:normal")), "dun", -18),
    (at_src(mk("click:next:normal")) - 0.07, "click", -24),
    (at_src(mk("click:guarded")) - 0.07, "click", -22),
    (at_src(mk("done:guarded")), "chime_good", -17),
    (at_src(mk("click:next:guarded")) - 0.07, "click", -24),
    (at_src(mk("click:refund")) - 0.07, "click", -22),
    (at_src(mk("done:refund")), "chime_refund", -16),
    (at_src(mk("click:next:refund")) - 0.07, "click", -24),
    (seg("verdict") - 0.05, "whoosh_big", -15),
    (seg("verdict") + 0.25 + 0.9, "pop", -19),
    (seg("verdict") + 0.85 + 0.9, "pop", -19),
    (at_src(mk("click:receipts")) - 0.07, "click", -24),
    (at_src(mk("click:receipts")) + 0.3, "swoosh_soft", -22),
    (at_src(mk("print:receipt refund")), "printer", -19),
    (at_src(mk("print:receipt refund")) + 0.72, "stamp", -16),
    (at_src(mk("print:receipt guarded")), "printer", -19),
    (at_src(mk("print:receipt guarded")) + 0.72, "stamp", -16),
    (at_src(mk("print:receipt normal")), "printer", -19),
    (QR_IN - 0.1, "whoosh_big", -15),
    (QR_POP + 0.05, "chime_end", -18),
]


def read_wav(path):
    with wave.open(str(path)) as w:
        x = np.frombuffer(w.readframes(w.getnframes()), "<i2").astype(np.float32) / 32768
        return x.reshape(-1, w.getnchannels())


def read_mp3(path):
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", str(path), "-f", "f32le", "-ac", "1", "-ar", str(SR), "-"],
        capture_output=True,
        check=True,
    ).stdout
    x = np.frombuffer(raw, "<f4")
    return np.stack([x, x], 1)


SFX_GAIN = 6  # dB on top of each cue's level: the effects sit about 8 dB under the voice at their peaks


def mix(path):
    out = np.zeros((int(DUR * SR), 2), np.float32)

    def add(x, at, db):
        i = int(round(at * SR))
        n = min(len(x), len(out) - i)
        out[i : i + n] += x[:n] * 10 ** (db / 20)

    for name, at in VOICE:
        add(read_mp3(WORK / "vo" / f"{name}.mp3"), at, 0)
    for at, name, db in CUES:
        add(read_wav(WORK / "sfx" / f"{name}.wav"), at, db + SFX_GAIN)
    fade = int(0.8 * SR)
    out[-fade:] *= np.linspace(1, 0, fade)[:, None]
    pcm = (np.clip(out, -1, 1) * 32767).astype("<i2")
    with wave.open(str(path), "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())


def loudnorm(src, dst):
    """Two-pass EBU R128 to -16 LUFS, so the level is right without pumping."""
    target = "I=-16:TP=-1.5:LRA=11"
    first = subprocess.run(
        ["ffmpeg", "-hide_banner", "-i", str(src), "-af", f"loudnorm={target}:print_format=json", "-f", "null", "-"],
        capture_output=True,
        text=True,
    ).stderr
    m = json.loads(first[first.rindex("{") : first.rindex("}") + 1])
    second = (
        f"loudnorm={target}:measured_I={m['input_i']}:measured_TP={m['input_tp']}:measured_LRA={m['input_lra']}"
        f":measured_thresh={m['input_thresh']}:offset={m['target_offset']}:linear=true"
    )
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(src), "-af", second, "-ar", str(SR), str(dst)], check=True)


def timeline():
    for s in segments:
        print(f"{s['T0']:6.2f}–{s['T1']:6.2f}  {s['name']:<13} src {s['s0']:6.2f}–{s['s1']:6.2f}  ×{s['speed']}")
    print()
    for name, at in VOICE:
        print(f"{at:6.2f}  voice {name}")
    print()
    for at, name, db in sorted(CUES):
        print(f"{at:6.2f}  {name:<13} {db} dB")


def sheet(times, path):
    tiles = [picture(float(t)).resize((480, 270), Image.LANCZOS) for t in times]
    cols = 4
    rows = (len(tiles) + cols - 1) // cols
    out = Image.new("RGB", (cols * 484, rows * 274), (0, 0, 0))
    for i, tile in enumerate(tiles):
        out.paste(tile, ((i % cols) * 484, (i // cols) * 274))
    out.save(path, quality=88)


def audio():
    """Remixes the sound and swaps it into the rendered video, keeping the picture as is."""
    out = WORK / "out"
    mix(out / "mix-raw.wav")
    loudnorm(out / "mix-raw.wav", out / "mix.wav")
    video = out / "tightgas-demo.mp4"
    tmp = out / "remux.mp4"
    subprocess.run(
        ["ffmpeg", "-v", "error", "-y", "-i", str(video), "-i", str(out / "mix.wav"), "-map", "0:v", "-map", "1:a",
         "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", "-shortest", str(tmp)],
        check=True,
    )
    tmp.replace(video)
    print("remixed", video)


def render():
    out = WORK / "out"
    out.mkdir(exist_ok=True)
    mix(out / "mix-raw.wav")
    loudnorm(out / "mix-raw.wav", out / "mix.wav")
    video = out / "tightgas-demo.mp4"
    enc = subprocess.Popen(
        [
            "ffmpeg", "-v", "error", "-y",
            "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
            "-i", str(out / "mix.wav"),
            "-c:v", "libx264", "-preset", "slow", "-crf", "17", "-pix_fmt", "yuv420p", "-profile:v", "high",
            "-tune", "animation", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart",
            "-shortest", str(video),
        ],
        stdin=subprocess.PIPE,
    )
    frames = int(DUR * FPS)
    for i in range(frames):
        enc.stdin.write(picture(i / FPS).tobytes())
        if i % 300 == 0:
            print(f"frame {i}/{frames}", flush=True)
    enc.stdin.close()
    enc.wait()
    print("wrote", video)


if __name__ == "__main__":
    cmd = sys.argv[2]
    if cmd == "timeline":
        timeline()
    elif cmd == "sheet":
        sheet(sys.argv[4:], sys.argv[3])
    elif cmd == "render":
        render()
    elif cmd == "audio":
        audio()
