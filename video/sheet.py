"""Tiles the recorded frames nearest to the given times into one contact sheet, for a quick look.
Usage: python3 video/sheet.py <recDir> <out.jpg> <t1> <t2> ..."""
import bisect, json, os, subprocess, sys, tempfile

rec, out, *times = sys.argv[1:]
rec = os.path.abspath(rec)
log = json.load(open(f"{rec}/log.json"))
ts = [f["recv"] for f in log["frames"]]
with tempfile.TemporaryDirectory() as tmp:
    for i, t in enumerate(map(float, times)):
        k = max(0, bisect.bisect_right(ts, t) - 1)
        os.symlink(f"{rec}/frames/{k:06d}.jpg", f"{tmp}/{i:03d}.jpg")
    cols = 4
    rows = (len(times) + cols - 1) // cols
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", f"{tmp}/%03d.jpg",
                    "-vf", f"scale=480:-1,tile={cols}x{rows}:padding=4", "-frames:v", "1", out], check=True)
