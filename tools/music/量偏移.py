# 量成片音轨相对曲库片段的时间偏移：拿成片第 1–11 秒，在片段里前后各 0.2 秒的范围里找最像的位置。
# 用法：python -I 量偏移.py <分析曲目.py 所在目录> <成片.mp4> <曲库片段.mp3>
import os
import sys

import numpy as np

sys.path.insert(0, os.path.abspath(sys.argv[1]))
import 分析曲目 as A  # noqa: E402

film, clip = sys.argv[2], sys.argv[3]
SR = A.SR
a = A.decode(film)[SR: 11 * SR]
b = A.decode(clip)
scores = []
for step in range(-200, 201):  # 成片的时间 t 对应片段的时间 t - step 毫秒
    shift = step / 1000 * SR
    start = int(round(SR - shift))
    seg = b[start: start + len(a)]
    if len(seg) < len(a):
        scores.append(-np.inf)
        continue
    scores.append(float(np.dot(a, seg)))
best = int(np.argmax(scores)) - 200
print(f"成片音轨比片段晚 {best:+d} 毫秒；相关峰是中位的 {(max(scores)) / (np.median([s for s in scores if s > -np.inf]) + 1e-12):.0f} 倍")
