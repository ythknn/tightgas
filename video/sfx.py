"""Synthesizes the demo video's sound effects as 48 kHz stereo WAVs, numpy only.

Usage: python3 video/sfx.py <outDir>
Every file is peak-normalized to 1.0; the edit sets each cue's level.
"""

import sys
import wave

import numpy as np

SR = 48_000
rng = np.random.default_rng(7)


def t_axis(dur):
    return np.arange(int(dur * SR)) / SR


def env(n, attack, release, shape=2.0):
    """Rises over `attack` of the length, then falls; `shape` bends the fall."""
    x = np.linspace(0, 1, n)
    a = np.clip(x / max(attack, 1e-6), 0, 1)
    r = np.clip((1 - x) / max(release, 1e-6), 0, 1) ** shape
    return np.minimum(a, r)


def swept_noise(dur, f0, f1, width=0.6, curve=1.0):
    """White noise through a band-pass whose centre glides from f0 to f1 (log scale), done by STFT."""
    n = int(dur * SR)
    frame, hop = 1024, 256
    noise = rng.standard_normal(n + frame)
    out = np.zeros(n + frame)
    win = np.hanning(frame)
    freqs = np.fft.rfftfreq(frame, 1 / SR)
    logf = np.log2(np.maximum(freqs, 1))
    for start in range(0, n, hop):
        k = (start / n) ** curve
        fc = np.log2(f0) + (np.log2(f1) - np.log2(f0)) * k
        gain = np.exp(-0.5 * ((logf - fc) / width) ** 2)
        spec = np.fft.rfft(noise[start : start + frame] * win) * gain
        out[start : start + frame] += np.fft.irfft(spec) * win
    return out[:n]


def tone(freq, dur, decay, partials=((1, 1.0),), drop=0.0):
    """A struck tone: sine partials with exponential decay; `drop` bends the pitch down."""
    t = t_axis(dur)
    f = freq * (1 - drop * (1 - np.exp(-t / 0.05)))
    phase = 2 * np.pi * np.cumsum(f) / SR
    x = sum(a * np.sin(m * phase) for m, a in partials)
    return x * np.exp(-t / decay) * env(len(t), 0.004 / dur, 1.0, 1.0)


def pan(x, start=0.0, end=0.0):
    """Equal-power pan from start to end, -1 left to 1 right."""
    p = np.linspace(start, end, len(x))
    ang = (p + 1) * np.pi / 4
    return np.stack([x * np.cos(ang), x * np.sin(ang)], axis=1)


def place(dst, src, at):
    i = int(at * SR)
    dst[i : i + len(src)] += src[: len(dst) - i]
    return dst


def norm(x):
    return x / (np.max(np.abs(x)) + 1e-9)


def save(path, x):
    x = norm(x if x.ndim == 2 else pan(x))
    pcm = (np.clip(x, -1, 1) * 32767 * 0.98).astype("<i2")
    with wave.open(path, "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())


def swoosh(dur=0.55, f0=380, f1=3200, l=-0.7, r=0.7):
    x = swept_noise(dur, f0, f1, width=0.55)
    return pan(x * env(len(x), 0.55, 0.45, 1.6), l, r)


def whoosh_big():
    body = swept_noise(0.95, 120, 2600, width=0.8, curve=0.8)
    air = swept_noise(0.95, 900, 7000, width=0.5, curve=0.8) * 0.5
    x = (body + air) * env(int(0.95 * SR), 0.6, 0.4, 1.4)
    thump = tone(58, 0.6, 0.16, drop=0.4)
    st = pan(x, -0.6, 0.6)
    st[int(0.52 * SR) : int(0.52 * SR) + len(thump)] += np.stack([thump, thump], 1)[: len(st) - int(0.52 * SR)] * 0.9
    return st


def riser():
    x = swept_noise(1.3, 300, 6000, width=0.45, curve=1.6)
    shimmer = sum(tone(f, 1.3, 0.5) * 0.08 for f in (1568, 2093, 2637))
    x = x * env(len(x), 0.9, 0.1, 1.0) + shimmer * env(len(x), 0.7, 0.3)
    return pan(x, -0.3, 0.3)


def click():
    t = t_axis(0.05)
    x = np.sin(2 * np.pi * 2600 * t) * np.exp(-t / 0.004) + rng.standard_normal(len(t)) * np.exp(-t / 0.0015) * 0.5
    x += np.sin(2 * np.pi * 900 * t) * np.exp(-t / 0.01) * 0.6
    return pan(x, 0.1, 0.1)


def pop():
    return pan(tone(880, 0.25, 0.07, partials=((1, 1.0), (2, 0.25)), drop=0.55))


def tear():
    n = int(0.6 * SR)
    x = np.zeros(n)
    pos = 0
    while pos < n - 2000:
        g = int(SR * rng.uniform(0.004, 0.018))
        burst = rng.standard_normal(g) * np.hanning(g) * rng.uniform(0.4, 1.0)
        x[pos : pos + g] += burst
        pos += int(g * rng.uniform(0.4, 1.1))
    hi = swept_noise(0.6, 2400, 5200, width=0.7)
    x = x * (0.6 + 0.4 * np.abs(hi) / (np.abs(hi).max() + 1e-9))
    x *= env(n, 0.15, 0.08, 1.0)
    return pan(x, -0.4, 0.5)


def flick():
    x = swept_noise(0.2, 1800, 6500, width=0.5)
    return pan(x * env(len(x), 0.3, 0.7, 2.0), -0.2, 0.6)


def printer(steps=14, every=0.05):
    """A thermal printer's feed: one short burr per animation step."""
    out = np.zeros(int((steps * every + 0.15) * SR))
    for i in range(steps):
        g = int(0.028 * SR)
        t = np.arange(g) / SR
        burr = rng.standard_normal(g) * np.exp(-t / 0.008)
        burr += np.sign(np.sin(2 * np.pi * 420 * t)) * np.exp(-t / 0.012) * 0.35
        place(out, burr * rng.uniform(0.8, 1.0), i * every)
    return pan(out, 0.0, 0.0)


def stamp():
    thud = tone(95, 0.35, 0.07, drop=0.5)
    t = t_axis(0.35)
    slap = rng.standard_normal(len(t)) * np.exp(-t / 0.012)
    return pan(thud * 1.0 + slap * 0.45)


def bell(freqs, gap, decay=0.45, dur=1.3):
    out = np.zeros(int(dur * SR))
    for i, f in enumerate(freqs):
        place(out, tone(f, dur - i * gap, decay, partials=((1, 1.0), (2.76, 0.18), (5.4, 0.06))), i * gap)
    return pan(out, -0.15, 0.15)


def main(out):
    effects = {
        "swoosh": swoosh(),
        "swoosh_soft": swoosh(0.38, 900, 4200, 0.5, -0.5),
        "swoosh_down": swoosh(0.5, 3600, 500, 0.6, -0.6),
        "whoosh_big": whoosh_big(),
        "riser": riser(),
        "click": click(),
        "pop": pop(),
        "tear": tear(),
        "flick": flick(),
        "printer": printer(),
        "stamp": stamp(),
        # Good news rises, the wasted fee falls.
        "chime_good": bell((784, 1175), 0.09),
        "chime_refund": bell((988, 1319, 1760), 0.07),
        "dun": bell((392, 294), 0.12, decay=0.3),
        "chime_end": bell((1047, 1319, 1568, 2093), 0.11, decay=0.6, dur=2.0),
    }
    for name, x in effects.items():
        save(f"{out}/{name}.wav", x)
    print("wrote", ", ".join(effects))


if __name__ == "__main__":
    main(sys.argv[1])
