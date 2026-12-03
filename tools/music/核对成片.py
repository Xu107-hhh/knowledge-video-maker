# 核对渲染出来的成片：响度、每个切点处的起音、淡入淡出；有配音时再量配乐被压低了多少。
# 用法：python -I 核对成片.py <分析曲目.py 所在目录> <工程目录> <成片.mp4> [旁白音频]
import os
import re
import subprocess
import sys

import numpy as np

sys.path.insert(0, os.path.abspath(sys.argv[1]))
import 分析曲目 as A  # noqa: E402

project, film_path = sys.argv[2], sys.argv[3]
narration = sys.argv[4] if len(sys.argv) > 4 else None
SR = A.SR


def ffmpeg(args):
    return subprocess.run(["ffmpeg", "-hide_banner", "-nostats", *args], capture_output=True, text=True, encoding="utf-8", errors="replace").stderr


text = ffmpeg(["-i", film_path, "-af", "ebur128=peak=true", "-f", "null", "-"])
block = text[text.rfind("Summary:"):]
grab = lambda pattern: float(re.search(pattern, block).group(1))
print(f"成片 {os.path.basename(film_path)}：响度 {grab(r'I:\s*(-?[\d.]+)\s*LUFS')} LUFS，真峰值 {grab(r'Peak:\s*(-?[\d.]+)\s*dBFS')} dBFS，响度范围 {grab(r'LRA:\s*(-?[\d.]+)\s*LU')} LU")

x = A.decode(film_path)
seconds = len(x) / SR
env = A.onset_envelope(x)
index = open(os.path.join(project, "index.html"), encoding="utf-8").read()
clips = [(float(m.group(1)), float(m.group(2))) for m in re.finditer(r'data-start="([\d.]+)" data-duration="([\d.]+)" data-track-index="0"', index)]
ends = np.cumsum([duration for _, duration in clips])[:-1]
ends = ends[ends < seconds - 0.2]  # 样片只渲染了开头，后面的切点不在音轨里
at = lambda t: float(env[max(0, int(round((t * SR - A.WIN / 2) / A.HOP)) - 2): int(round((t * SR - A.WIN / 2) / A.HOP)) + 3].max())
typical = float(np.median(env[int(2 * A.FPS): int((seconds - 2) * A.FPS)]))
print(f"音轨长 {seconds:.2f} s，{len(clips)} 个镜头，{len(ends)} 个切点")
for t in ends:
    window = env[int((t - 0.1) * A.FPS): int((t + 0.1) * A.FPS)]
    peak = (int(np.argmax(window)) + int((t - 0.1) * A.FPS)) / A.FPS - A.WIN / 2 / SR - t
    print(f"  切点 {t:6.2f} s：此处起音是全片中位的 {at(t) / typical:4.1f} 倍，±0.1 秒内最强的起音在 {peak * 1000:+5.0f} 毫秒")


def rms_db(a, b):
    seg = x[int(a * SR): int(b * SR)]
    return 10 * np.log10(np.mean(seg ** 2) + 1e-12)


print(f"淡入：0–0.05 秒 {rms_db(0, 0.05):.1f} dB，0.5–1 秒 {rms_db(0.5, 1):.1f} dB；淡出：结尾前 2.5–2 秒 {rms_db(seconds - 2.5, seconds - 2):.1f} dB，最后 0.1 秒 {rms_db(seconds - 0.1, seconds):.1f} dB")

if narration:
    peak_level = float(re.findall(r"max_volume:\s*(-?[\d.]+)\s*dB", ffmpeg(["-i", narration, "-af", "volumedetect", "-f", "null", "-"]))[-1])
    threshold = max(-60.0, min(-25.0, peak_level - 25))
    silence, opened = [], None
    for m in re.finditer(r"silence_(start|end):\s*(-?[\d.]+)", ffmpeg(["-i", narration, "-af", f"silencedetect=noise={threshold:.1f}dB:d=0.3", "-f", "null", "-"])):
        if m.group(1) == "start":
            opened = max(0.0, float(m.group(2)))
        elif opened is not None:
            silence.append((opened, float(m.group(2))))
            opened = None
    speech, cursor = [], 0.0
    for a, b in silence:
        if a > cursor:
            speech.append((cursor, min(a, seconds)))
        cursor = max(cursor, b)
    if cursor < min(seconds, len(A.decode(narration)) / SR):
        speech.append((cursor, min(seconds, len(A.decode(narration)) / SR)))
    during = [rms_db(a + 0.2, b - 0.2) for a, b in speech if b - a > 0.5]
    short, long_ = [], []
    for (a, b), (c, d) in zip(speech, speech[1:]):
        if 0.6 <= c - b <= 1.3 and c - b > 0.5:
            short.append(rms_db(b + 0.15, c - 0.1))
        if c - b > 1.3:
            long_.append(rms_db(b + 1.2, c - 0.1))
    print(f"有配音：说话区段 {len(speech)} 段；说话时整体 {np.mean(during):.1f} dB；短停顿里（只剩压低的配乐）{np.mean(short) if short else float('nan'):.1f} dB，"
          f"长停顿后段（配乐回升）{np.mean(long_) if long_ else float('nan'):.1f} dB")
    if short:
        print(f"  → 人声比压低后的配乐高 {np.mean(during) - np.mean(short):.1f} dB；" + (f"长停顿里配乐回升了 {np.mean(long_) - np.mean(short):.1f} dB" if long_ else "没有超过 1.3 秒的停顿，配乐没有回升"))
