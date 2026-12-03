# 合成一段节拍位置精确已知的测试音，用来校准节拍分析工具。
# 用法：python -I 合成测试音.py <输出.wav> [BPM=100] [秒数=70] [前奏秒数=8]
import sys
import wave

import numpy as np

out = sys.argv[1]
bpm = float(sys.argv[2]) if len(sys.argv) > 2 else 100.0
seconds = float(sys.argv[3]) if len(sys.argv) > 3 else 70.0
intro = float(sys.argv[4]) if len(sys.argv) > 4 else 8.0
rate = 44100
beat = 60.0 / bpm
n = int(seconds * rate)
t = np.arange(n) / rate
mix = np.zeros(n)

def add(signal, start):
    i = int(round(start * rate))
    j = min(n, i + signal.size)
    if j > i:
        mix[i:j] += signal[: j - i]

rng = np.random.default_rng(7)
pad = 0.06 * (np.sin(2 * np.pi * 220 * t) + np.sin(2 * np.pi * 277.18 * t) + np.sin(2 * np.pi * 329.63 * t))
mix += pad * (0.6 + 0.4 * np.sin(2 * np.pi * 0.1 * t))
k = 0
while k * beat < seconds:
    at = k * beat
    if at >= intro:
        strong = k % 4 == 0
        # 底鼓：强的那一拍更响，并带一个从 90 Hz 滑到 45 Hz 的头。
        length = int(0.28 * rate)
        tt = np.arange(length) / rate
        freq = np.linspace(90 if strong else 70, 45, length)
        kick = np.sin(2 * np.pi * np.cumsum(freq) / rate) * np.exp(-tt * 16)
        add(kick * (0.9 if strong else 0.5), at)
        if strong:
            length = int(0.5 * rate)
            tt = np.arange(length) / rate
            add(np.sin(2 * np.pi * 110 * tt) * np.exp(-tt * 7) * 0.35, at)
        # 反拍上的踩镲。
        length = int(0.05 * rate)
        hat = rng.standard_normal(length) * np.exp(-np.arange(length) / rate * 90) * (0.08 if strong else 0.05)
        add(hat, at + beat / 2)
    k += 1

peak = np.abs(mix).max()
data = (mix / peak * 0.7 * 32767).astype("<i2")
with wave.open(out, "wb") as handle:
    handle.setnchannels(1)
    handle.setsampwidth(2)
    handle.setframerate(rate)
    handle.writeframes(data.tobytes())
print(f"{out}: {seconds:.1f} s, {bpm:g} BPM, 强拍在小节第 1 拍, 底鼓从 {intro:g} s 起, 每拍 {beat:.4f} s")
