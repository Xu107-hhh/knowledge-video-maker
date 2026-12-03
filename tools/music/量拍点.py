# 量每首候选曲"拍点有多明显"：拍点处的起音是拍子中间的多少倍。只读整曲，不剪。
# 用法：python -I 量拍点.py <分析曲目.py 所在目录> <整曲.mp3> <分析.json>
import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.abspath(sys.argv[1]))
import 分析曲目 as A  # noqa: E402

analysis = json.load(open(sys.argv[3], encoding="utf-8"))
x = A.decode(sys.argv[2])
beats = np.array(analysis["beats"])
beats = beats[(beats > 5) & (beats < len(x) / A.SR - 5)]
lag, ratio = A.align(x, beats)
print(f"{analysis['file']:24s} {analysis['bpm']:7.2f} BPM  拍点起音倍数 {ratio:5.2f}  偏移 {lag * 1000:+6.1f} ms  一致 {analysis['beat_consistency']}  {analysis['use']}")
