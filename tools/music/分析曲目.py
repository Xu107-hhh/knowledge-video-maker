# 量一首曲子的速度、拍点、小节、段落和能量，并给出建议截取的片段。
# 用法：python -I 分析曲目.py <音频> <输出.json> [输出.png]
# 只用到 numpy、scipy、Pillow 和 ffmpeg。拍点时间以文件开头为 0。
import json
import os
import re
import subprocess
import sys

import numpy as np
from scipy.signal import stft

SR = 22050
WIN = 1024
HOP = 256
FPS = SR / HOP
# 谱通量的峰比真实起音提前的量：在 100 BPM 的合成底鼓上标定，加完后逐拍误差均值 +1.3 ms、标准差 3.3 ms。
ONSET_BIAS = 0.010
BPM_RANGE = (55.0, 180.0)
BPM_PRIOR = 110.0
TIGHTNESS = 100.0
FIT_TOL = 0.035


def run(args, **kwargs):
    return subprocess.run(args, capture_output=True, check=True, **kwargs)


def decode(path):
    raw = run(["ffmpeg", "-v", "error", "-i", path, "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"]).stdout
    x = np.frombuffer(raw, dtype="<f4").astype(np.float64)
    peak = np.abs(x).max()
    return x / peak if peak > 0 else x


def loudness(path):
    text = run(["ffmpeg", "-hide_banner", "-nostats", "-i", path, "-af", "ebur128=peak=true", "-f", "null", "-"],
               text=True, encoding="utf-8", errors="replace").stderr
    block = text[text.rfind("Summary:"):] if "Summary:" in text else text

    def find(pattern):
        m = re.search(pattern, block)
        return float(m.group(1)) if m else None

    return {"lufs": find(r"I:\s*(-?[\d.]+)\s*LUFS"), "lra": find(r"LRA:\s*(-?[\d.]+)\s*LU"),
            "true_peak_db": find(r"Peak:\s*(-?[\d.]+)\s*dBFS")}


def analyse(path, bias=ONSET_BIAS):
    """返回 (结果字典, 解码后的单声道音频, 画图要用的元组)。"""
    x = decode(path)
    seconds = len(x) / SR
    f, _, Z = stft(x, fs=SR, window="hann", nperseg=WIN, noverlap=WIN - HOP, boundary=None, padded=False)
    S = np.log1p(1000.0 * np.abs(Z))
    masks = {"low": f < 150, "mid": (f >= 150) & (f < 2000), "high": f >= 2000}
    env = {}
    for name, mask in masks.items():
        flux = np.zeros(S.shape[1])
        flux[1:] = np.maximum(S[mask, 1:] - S[mask, :-1], 0).sum(axis=0)
        env[name] = flux
    onset = sum(env[name] / (env[name].std() + 1e-12) for name in ("low", "mid", "high")) / 3
    env["high"] = env["mid"] + env["high"]
    bpm, acf = tempo(onset)
    result = {"file": os.path.basename(path), "seconds": round(seconds, 3), "loudness": loudness(path)}
    beats = track_beats(onset, FPS * 60.0 / bpm)
    beats_t = (beats * HOP + WIN / 2) / SR + bias
    if len(beats_t) < 8:
        result.update({"bpm": None, "beats": [], "bars": [], "note": "拍点太少，不做卡点"})
        return result, x, None
    period = float(np.median(np.diff(beats_t)))
    slope, phase, residual, keep = fit_grid(beats_t, period)
    gaps = np.diff(beats_t) / period
    consistency = float(np.mean(np.abs(gaps - np.round(gaps)) < 0.1))
    chroma = beat_chroma(f, S, beats_t)
    meter, phase_i, ratio, scores, meter_scores = pick_meter(beats_t, env, chroma)
    local = local_residual(beats_t, period)
    snap = "snap" if local <= 25 and consistency >= 0.95 and len(beats_t) >= 40 else "bed"
    bars_t = beats_t[phase_i::meter]
    steady = residual <= FIT_TOL and keep >= 0.9
    if steady:
        # 速度稳定时，小节线取拟合直线上的点，比单个拍点稳。
        k = np.round((bars_t - phase) / slope).astype(int)
        bars_t = phase + k * slope
    beat_db = level_db(x, beats_t)
    bar_db = np.array([beat_db[i:i + meter].mean() for i in range(phase_i, len(beat_db) - meter + 1, meter)])
    sections = find_sections(bar_features(S, masks, beats_t[phase_i:], meter), bars_t)
    result.update({
        "bpm": round(60.0 / slope, 2),
        "beat_seconds": round(slope, 5),
        "first_beat": round(float(beats_t[0]), 4),
        "beats": [round(float(t), 4) for t in beats_t],
        "bars": [round(float(t), 4) for t in bars_t],
        "beats_per_bar": int(meter),
        "meter_scores": meter_scores,
        "downbeat_phase": int(phase_i),
        "downbeat_confidence": round(float(ratio), 3),
        "downbeat_scores": [round(float(s), 3) for s in scores],
        "beat_consistency": round(consistency, 3),
        "grid_residual_ms": round(float(residual) * 1000, 1),
        "local_residual_ms": round(local, 1),
        "grid_fit": round(float(keep), 3),
        "grid": "steady" if steady else "drifting",
        "use": snap,
        "sections": sections,
        "bar_db": [round(float(v), 2) for v in bar_db],
        "excerpt": suggest_excerpt(bars_t, bar_db, sections),
    })
    return result, x, (beats_t, bars_t, bar_db)


def tempo(onset):
    """按窗口平均的自相关估速度；半速和倍速的候选一起算分。"""
    o = onset - onset.mean()
    win = int(12 * FPS)
    max_lag = int(FPS * 60 / 25)
    acf = np.zeros(max_lag + 1)
    count = 0
    for start in range(0, max(1, len(o) - win + 1), int(2 * FPS)):
        seg = o[start:start + win]
        if len(seg) < win:
            continue
        spec = np.fft.rfft(seg, 2 * win)
        acf += np.fft.irfft(spec * np.conj(spec), 2 * win)[: max_lag + 1]
        count += 1
    if count == 0:
        acf = np.correlate(o, o, "full")[len(o) - 1: len(o) + max_lag]
        count = 1
    acf /= count
    acf /= np.maximum(win - np.arange(len(acf)), 1)  # 无偏：长滞后用到的样本少
    bpms = np.linspace(BPM_RANGE[0], BPM_RANGE[1], 2001)
    lags = FPS * 60 / bpms
    axis = np.arange(len(acf))

    def sample(lag):
        return np.interp(lag, axis, acf)

    score = sample(lags) + 0.5 * sample(2 * lags) + 0.5 * sample(lags / 2)
    prior = np.exp(-0.5 * (np.log2(bpms / BPM_PRIOR) / 0.9) ** 2)
    score = score * (0.6 + 0.4 * prior)
    i = int(np.argmax(score))
    best = float(bpms[i])
    if 0 < i < len(score) - 1:  # 抛物线插值细化
        a, b, c = score[i - 1], score[i], score[i + 1]
        denom = a - 2 * b + c
        if denom != 0:
            best = float(bpms[i] + 0.5 * (a - c) / denom * (bpms[1] - bpms[0]))
    return best, acf


def track_beats(onset, period):
    """动态规划跟拍（Ellis 2007）：拍点落在起音强的位置，同时相邻拍点的间隔尽量接近一拍。"""
    o = onset.copy()
    width = int(round(0.4 * FPS)) | 1
    o = np.maximum(o - np.convolve(o, np.ones(width) / width, mode="same"), 0)
    sd = o.std()
    if sd > 0:
        o /= sd
    n = len(o)
    score = np.zeros(n)
    backlink = np.full(n, -1, dtype=np.int64)
    lo, hi = int(round(period * 0.5)), int(round(period * 2.0))
    for t in range(n):
        m0, m1 = max(0, t - hi), max(0, t - lo)
        if m1 > m0:
            m = np.arange(m0, m1)
            vals = score[m] - TIGHTNESS * np.log((t - m) / period) ** 2
            j = int(np.argmax(vals))
            score[t] = o[t] + vals[j]
            backlink[t] = m0 + j
        else:
            score[t] = o[t]
    t = int(np.argmax(score))
    beats = []
    while t >= 0:
        beats.append(t)
        t = backlink[t]
    return np.array(beats[::-1])


def fit_grid(beats_t, period):
    """拍点对等间隔直线做拟合：返回周期、相位、残差标准差和留下的比例。"""
    k = np.concatenate([[0], np.cumsum(np.round(np.diff(beats_t) / period).astype(int))])
    good = np.ones(len(beats_t), bool)
    slope, intercept = period, float(beats_t[0])
    for _ in range(3):
        A = np.stack([k[good], np.ones(int(good.sum()))], 1)
        (slope, intercept), *_ = np.linalg.lstsq(A, beats_t[good], rcond=None)
        resid = beats_t - (intercept + slope * k)
        good = np.abs(resid) < max(FIT_TOL, 2.5 * resid[good].std())
    return float(slope), float(intercept % slope), float(resid[good].std()), float(good.mean())


def env_at(env, t):
    i = int(round((t * SR - WIN / 2) / HOP))
    return float(env[max(0, i - 4): i + 5].max())


def onset_envelope(x):
    """三频带归一后相加的起音包络，和 analyse 里跟拍用的同一种。"""
    f, _, Z = stft(x, fs=SR, window="hann", nperseg=WIN, noverlap=WIN - HOP, boundary=None, padded=False)
    S = np.log1p(1000.0 * np.abs(Z))
    total = 0
    for mask in (f < 150, (f >= 150) & (f < 2000), f >= 2000):
        flux = np.zeros(S.shape[1])
        flux[1:] = np.maximum(S[mask, 1:] - S[mask, :-1], 0).sum(axis=0)
        total = total + flux / (flux.std() + 1e-12)
    return total / 3


def align(x, beats):
    """把拍点整体前后挪，看起音在哪个偏移上最强（负值说明量到的拍点略早）；
    返回这个偏移，以及拍点处的起音是拍子中间的多少倍——倍数越高，拍点越明显。
    每个位置取前后一帧里最强的起音，所以最高分是一片平台而不是一个尖，偏移取平台的中心。"""
    env = onset_envelope(x)
    inner = beats[(beats > 0.6) & (beats < len(x) / SR - 0.6)]
    step = float(np.median(np.diff(inner)))
    at = lambda t: float(env[max(0, int(round((t * SR - WIN / 2) / HOP)) - 1): int(round((t * SR - WIN / 2) / HOP)) + 2].max())
    lags = np.arange(-0.12, 0.1201, HOP / SR)
    scores = np.array([np.mean([at(t + lag) for t in inner]) for lag in lags])
    middle = np.mean([at(t + step / 2) for t in inner])
    return float(np.mean(lags[scores >= scores.max() - 1e-6])), float(scores.max() / (middle + 1e-9))


def beat_chroma(f, S, beats_t):
    """每个拍子的音级能量分布（12 维），用来看和弦在哪一拍换。"""
    names = np.round(12 * np.log2(np.maximum(f[f >= 55], 1e-9) / 440.0)).astype(int) % 12
    band = S[f >= 55]
    rows = []
    for i, t in enumerate(beats_t):
        end = beats_t[i + 1] if i + 1 < len(beats_t) else t + 0.6
        a, b = int(t * FPS), max(int(t * FPS) + 1, int(end * FPS))
        row = np.array([band[names == k, a:b].sum() for k in range(12)])
        rows.append(row / (np.linalg.norm(row) + 1e-9))
    return np.array(rows)


def accents(beats_t, env, chroma):
    """每一拍的三种重音线索，各自归一到同一尺度：低频起音（底鼓）、中高频起音（军鼓、镲）、前一拍到这一拍的和弦变化。"""
    low = np.array([env_at(env["low"], t) for t in beats_t])
    high = np.array([env_at(env["high"], t) for t in beats_t])
    change = np.concatenate([[0.0], 1.0 - (chroma[1:] * chroma[:-1]).sum(axis=1)]) if len(chroma) > 1 else np.zeros(len(beats_t))
    scale = lambda v: v / (np.percentile(v, 95) + 1e-9)
    return scale(low), scale(high), scale(change)


def downbeat(beats_t, env, chroma, meter):
    """小节第一拍：底鼓最重的一拍，参考中高频起音和和弦变化。返回拍位序号、最强和次强的比值、各拍位分数。"""
    low, high, change = accents(beats_t, env, chroma)
    scores = []
    for phase in range(meter):
        idx = np.arange(phase, len(beats_t), meter)
        scores.append(float(np.mean(1.5 * low[idx] + 0.5 * high[idx] + 2.0 * change[idx])) if len(idx) >= 2 else 0.0)
    order = np.argsort(scores)[::-1]
    return int(order[0]), float(scores[order[0]] / max(scores[order[1]], 1e-9)), scores


def pick_meter(beats_t, env, chroma):
    """三拍子和四拍子比：重音序列隔 3、6、9 拍的自相关，对隔 4、8 拍的。分不清时按四拍子。"""
    low, high, change = accents(beats_t, env, chroma)
    series = low + 0.5 * high + 2.0 * change
    series = series - series.mean()
    var = np.mean(series ** 2) + 1e-9
    acf = lambda lag: float(np.mean(series[:-lag] * series[lag:]) / var) if len(series) > lag + 8 else 0.0
    three = float(np.mean([acf(3), acf(6), acf(9)]))
    four = float(np.mean([acf(4), acf(8)]))
    # 三拍子要拿到明显为正、且明显高于四拍子的分才算；流行和电影配乐绝大多数是四拍子。
    meter = 3 if three > 0.25 and three > 1.25 * four else 4
    phase, ratio, scores = downbeat(beats_t, env, chroma, meter)
    return meter, phase, ratio, scores, [round(three, 3), round(four, 3)]


def local_residual(beats_t, period):
    """每个拍点和左右两个拍点中点的偏差（毫秒）的中位数：速度会漂时，它才说明拍点准不准。"""
    gaps = np.diff(beats_t) / period
    ok = np.abs(gaps - 1) < 0.15
    i = np.arange(1, len(beats_t) - 1)[ok[:-1] & ok[1:]]
    if not len(i):
        return 999.0
    return float(np.median(np.abs(beats_t[i] - (beats_t[i - 1] + beats_t[i + 1]) / 2)) * 1000)


def level_db(x, times):
    out = []
    for i, t in enumerate(times):
        end = times[i + 1] if i + 1 < len(times) else t + 0.6
        seg = x[int(t * SR): int(end * SR)]
        out.append(10 * np.log10(np.mean(seg ** 2) + 1e-12) if seg.size else -90.0)
    return np.array(out)


def bar_features(S, masks, beats, meter):
    """每个小节三个频带的平均能量和整体能量，用来找段落变化。"""
    rows = []
    for i in range(0, len(beats) - meter, meter):
        a, b = int(beats[i] * FPS), int(beats[i + meter] * FPS)
        if b > a:
            rows.append([np.log1p(S[mask, a:b].mean() * 1000) for mask in masks.values()] + [np.log1p(S[:, a:b].mean() * 1000)])
    return np.array(rows)


def find_sections(features, bars_t):
    """在音色和电平突然变化的小节处切段落（Foote 核）。"""
    n = len(features)
    if n < 8:
        return []
    F = features - features.mean(0)
    F = F / (F.std(0) + 1e-9)
    D = np.sqrt(((F[:, None, :] - F[None, :, :]) ** 2).sum(-1))
    D /= D.max() + 1e-9
    size = min(8, n // 2 * 2)  # 前后各 4 个小节；再大就够不到曲子开头的段落变化
    L = size // 2
    K = np.where((np.arange(size)[:, None] < L) != (np.arange(size)[None, :] < L), 1.0, -1.0)  # 对角两块为负
    novelty = np.zeros(n)
    for t in range(L, n - L):
        novelty[t] = (K * D[t - L:t + L, t - L:t + L]).sum()
    novelty = np.convolve(novelty, np.ones(3) / 3, mode="same")
    peak = novelty.mean() + 0.6 * novelty.std()
    picks = []
    for t in range(2, n - 1):
        if novelty[t] >= peak and novelty[t] >= novelty[t - 2:t + 3].max() and (not picks or t - picks[-1] >= 6):
            picks.append(t)
    return [{"start": round(float(bars_t[p]), 3), "bars": int((picks[i + 1] if i + 1 < len(picks) else n) - p)} for i, p in enumerate(picks)]


def suggest_excerpt(bars_t, bar_db, sections, target=100.0, shortest=80.0):
    """取最早进入主段、电平稳定的一段小节作为底乐片段；没有这样的段落再退到最平的一段。"""
    n = len(bars_t)
    if n < 10:
        return None
    bar_len = float(np.median(np.diff(bars_t)))
    need = int(np.ceil(shortest / bar_len))
    top = float(np.percentile(bar_db, 95))
    boundaries = {int(np.argmin(np.abs(bars_t - s["start"]))) for s in sections}
    best = None
    for i in range(1, n - 8):
        want = min(int(round(target / bar_len)), n - 1 - i)
        window = bar_db[i:i + want]
        if window.mean() < top - 6:
            continue
        head = max(0.0, window.max() - window[0])  # 开头离这段最高点有多远
        flat = float(window.std()) + 0.6 * head + 4.0 * max(0, need - want) / need
        if flat <= 4.0 and want >= need and window.mean() >= top - 5:
            return {"start_bar": int(i), "start": round(float(bars_t[i]), 3), "bars": int(want),
                    "seconds": round(float(want * bar_len), 2), "end": round(float(bars_t[i] + want * bar_len), 3)}
        score = flat + (0.0 if i in boundaries else 2.0) + 0.02 * i
        if best is None or score < best[0]:
            best = (score, i, want)
    if best is None:
        return {"start_bar": 0, "start": round(float(bars_t[0]), 3), "note": "没有稳定的主段，取整曲"}
    _, i, want = best
    return {"start_bar": int(i), "start": round(float(bars_t[i]), 3), "bars": int(want),
            "seconds": round(float(want * bar_len), 2), "end": round(float(bars_t[i] + want * bar_len), 3)}


def plot(path, x, beats_t, bars_t, bar_db, sections, excerpt, bpm):
    from PIL import Image, ImageDraw, ImageFont
    W, H = 1800, 420
    img = Image.new("RGB", (W, H), "white")
    draw = ImageDraw.Draw(img)
    try:
        font = ImageFont.truetype("C:/Windows/Fonts/msyh.ttc", 15)
    except OSError:
        font = ImageFont.load_default()
    seconds = len(x) / SR
    px = lambda t: int(60 + t / seconds * (W - 90))
    top, bottom = 40, 300

    def y_of(db):
        return int(bottom - np.clip((db + 45) / 45, 0, 1) * (bottom - top))

    bar_len = float(np.median(np.diff(bars_t))) if len(bars_t) > 1 else 0.0
    draw.text((12, 8), f"{bpm:g} BPM，每小节 {bar_len:.2f} s，共 {seconds:.0f} s；蓝线是每个小节的电平（dB），红线是段落", fill="black", font=font)
    for db in (-40, -30, -20, -10, 0):
        draw.line([(60, y_of(db)), (W - 30, y_of(db))], fill=(225, 225, 225))
        draw.text((14, y_of(db) - 8), f"{db}", fill=(120, 120, 120), font=font)
    if excerpt and excerpt.get("end"):
        draw.rectangle([px(excerpt["start"]), top - 8, px(excerpt["end"]), bottom], fill=(255, 244, 190))
        draw.text((px(excerpt["start"]) + 6, top + 4), f"建议片段 {excerpt['start']:.1f} s 起，{excerpt['seconds']:.0f} s", fill=(150, 100, 0), font=font)
    pts = [(px(t), y_of(db)) for t, db in zip(bars_t, bar_db)]
    if len(pts) > 1:
        draw.line(pts, fill=(30, 90, 200), width=2)
    for i, t in enumerate(bars_t):
        x0 = px(t)
        draw.line([(x0, bottom), (x0, bottom + 10)], fill=(90, 90, 90))
        if i % 8 == 0:
            draw.text((x0 - 10, bottom + 14), f"{t:.0f}", fill=(90, 90, 90), font=font)
    for s in sections or []:
        x0 = px(s["start"])
        draw.line([(x0, top - 8), (x0, bottom)], fill=(200, 80, 80))
    draw.line([(px(0), 370), (W - 30, 370)], fill=(230, 230, 230))
    draw.text((12, 362), "拍点", fill=(120, 120, 120), font=font)
    for t in beats_t:
        draw.line([(px(t), 366), (px(t), 376)], fill=(60, 60, 60))
    img.save(path)


def main():
    path, out_json = sys.argv[1], sys.argv[2]
    out_png = sys.argv[3] if len(sys.argv) > 3 else None
    bias = float(os.environ.get("ONSET_BIAS", ONSET_BIAS))  # 标定时用环境变量试不同的偏差
    result, x, extra = analyse(path, bias)
    if out_png and extra is not None:
        plot(out_png, x, *extra, result["sections"], result["excerpt"], result["bpm"])
    with open(out_json, "w", encoding="utf-8") as handle:
        json.dump(result, handle, ensure_ascii=False, indent=1)
    shown = {k: v for k, v in result.items() if k not in ("beats", "bars", "bar_db")}
    print(json.dumps(shown, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
