# 合成两声界面音效，给技能当可选的音效素材：条目入场时的轻点、镜头切换时的划音。
# 纯代码生成，不依赖任何采样；用法：python -I 合成音效.py <输出目录>
import os
import sys
import wave

import numpy as np

SR = 48000
out = sys.argv[1]
os.makedirs(out, exist_ok=True)
rng = np.random.default_rng(20261204)


def write(name, signal):
    signal = np.asarray(signal, dtype="<f8")
    signal = signal / (np.abs(signal).max() + 1e-12) * 10 ** (-6 / 20)  # 峰值 -6 dBFS，混音时再按音量属性往下压
    data = (signal * 32767).astype("<i2")
    with wave.open(os.path.join(out, name), "wb") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(SR)
        handle.writeframes(data.tobytes())
    print(f"{name}：{len(data) / SR * 1000:.0f} 毫秒，峰值 -6 dBFS")


# 轻点：两个不成谐波关系的短促衰减音（1250 和 1870 Hz），加 2 毫秒的噪声起音，听起来是"嗒"而不是"叮"。
length = int(0.09 * SR)
t = np.arange(length) / SR
tick = np.sin(2 * np.pi * 1250 * t) * np.exp(-t / 0.012) + 0.55 * np.sin(2 * np.pi * 1870 * t) * np.exp(-t / 0.008)
click = rng.standard_normal(length) * np.exp(-t / 0.0015)
tick += 0.5 * np.convolve(click, np.ones(6) / 6, mode="same")
tick *= np.minimum(1, t / 0.0015)  # 起音 1.5 毫秒，避免爆音
write("tick.wav", tick)

# 划音：白噪声过一个中心频率从 3.2 kHz 滑到 700 Hz 的带通，响度先升后降，峰在 0.12 秒——切换那一刻正好是峰。
# 时变滤波用频谱上的高斯掩膜做：每一帧只留中心频率附近约 0.6 个八度的噪声。
from scipy.signal import istft, stft

length = int(0.30 * SR)
noise = np.pad(rng.standard_normal(length), (0, 1024))  # 末尾补一段，保证逆变换后长度够
freqs, _, spectrum = stft(noise, fs=SR, nperseg=1024, noverlap=1024 - 256)
times = np.arange(spectrum.shape[1]) * 256 / SR
center = 3200 * (700 / 3200) ** (times / 0.30)
mask = np.exp(-0.5 * (np.log2(np.maximum(freqs[:, None], 1) / center[None, :]) / 0.6) ** 2)
_, swept = istft(spectrum * mask, fs=SR, nperseg=1024, noverlap=1024 - 256)
whoosh = swept[:length]
envelope = np.where(np.arange(length) < int(0.12 * SR), (np.arange(length) / (0.12 * SR)) ** 2.2, np.exp(-(np.arange(length) - 0.12 * SR) / (0.07 * SR)))
whoosh = whoosh * envelope
whoosh[:48] *= np.linspace(0, 1, 48)
write("whoosh.wav", whoosh)
