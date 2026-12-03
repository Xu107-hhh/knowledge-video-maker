#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { mediaEnvironment } from "./media-env.mjs";

// 量一首曲子的速度、拍点和小节线。移植自素材包里的 Python 版分析曲目.py（knowledge-video-maker-assets/tools/music/）：算法、常数和运算顺序都照搬，
// 用到 numpy 的地方也按它的算（半偶舍入、成对求和、并列时取第一个），在 numpy 2.4、scipy 1.17 上同一个文件量出来的结果逐位相同。拍点时间以文件开头为 0。
// 用法：node beats.mjs <音频> [--json]
const SR = 22050, WIN = 1024, HOP = 256, FPS = SR / HOP, BINS = WIN / 2 + 1;
// 谱通量的峰比真实起音提前的量：在 100 BPM 的合成底鼓上标定，加完后逐拍误差均值 +1.3 ms、标准差 3.3 ms。
const ONSET_BIAS = 0.010;
const BPM_RANGE = [55.0, 180.0], BPM_PRIOR = 110.0, TIGHTNESS = 100.0, FIT_TOL = 0.035;

function requireValue(test, message) {
  if (!test) throw new Error(message);
}

// Python 的 round 和 np.round 对恰好一半取偶数；toFixed 和 Math.round 都是向上。
const iround = x => { const low = Math.floor(x), part = x - low; return part < 0.5 || (part === 0.5 && low % 2 === 0) ? low : low + 1; };

// 同一个规则的小数版：x = m·2^-k 的精确十进制展开是 m·5^k/10^k，用 BigInt 截到 n 位再按十进制字面量转回来。
const bits = new DataView(new ArrayBuffer(8));
function round(x, n) {
  if (!Number.isFinite(x)) return x;
  bits.setFloat64(0, Math.abs(x));
  const exp = bits.getUint32(0) >>> 20 & 0x7ff, k = exp ? Math.max(0, 1075 - exp) : 1074;
  if (k <= n) return x;
  const exact = (bits.getBigUint64(0) & 0xfffffffffffffn | (exp ? 1n << 52n : 0n)) * 5n ** BigInt(k), cut = 10n ** BigInt(k - n);
  let whole = exact / cut;
  const rest = exact % cut, half = cut >> 1n;
  if (rest > half || (rest === half && whole % 2n)) whole++;
  const text = whole.toString().padStart(n + 1, "0");
  return Number((x < 0 ? "-" : "") + (n ? text.slice(0, -n) + "." + text.slice(-n) : text));
}

// numpy 求和用的分块成对累加：顺序不同会让标准差在 1e-14 量级上变，跟拍时并列的比较就变了。
function npSum(a, from = 0, to = a.length) {
  const n = to - from;
  if (n < 8) { let sum = 0; for (let i = from; i < to; i++) sum += a[i]; return sum; }
  if (n <= 128) {
    const part = [0, 0, 0, 0, 0, 0, 0, 0];
    let i = from;
    for (; i + 8 <= to; i += 8) for (let j = 0; j < 8; j++) part[j] += a[i + j];
    let sum = ((part[0] + part[1]) + (part[2] + part[3])) + ((part[4] + part[5]) + (part[6] + part[7]));
    for (; i < to; i++) sum += a[i];
    return sum;
  }
  const half = n >> 1;
  return npSum(a, from, from + (half - half % 8)) + npSum(a, from + (half - half % 8), to);
}
const mean = a => npSum(a) / a.length;
const std = a => { const center = mean(a); return Math.sqrt(mean(a.map(v => (v - center) * (v - center)))); };
const median = a => { const s = Float64Array.from(a).sort(), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const diff = a => a.slice(1).map((v, i) => v - a[i]);

// np.percentile 的线性插值：插值位置落在后一半时改从大的一端算，两头才对称。
function percentile(values, q) {
  const sorted = Float64Array.from(values).sort(), last = sorted.length - 1, at = q / 100 * last, low = Math.floor(at);
  if (low >= last) return sorted[last];
  const gap = sorted[low + 1] - sorted[low];
  return at - low < 0.5 ? sorted[low] + gap * (at - low) : sorted[low + 1] - gap * (1 - (at - low));
}

// 基 2 迭代 FFT。旋转因子和码位倒序表按长度各建一次；逐级递推会积累误差，所以直接查表。
function fftPlan(n) {
  const rev = new Uint32Array(n), cos = new Float64Array(n / 2), sin = new Float64Array(n / 2);
  for (let i = 0; i < n; i++) rev[i] = (rev[i >> 1] >> 1) | ((i & 1) << (Math.log2(n) - 1));
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / n); sin[i] = Math.sin(2 * Math.PI * i / n); }
  return { n, rev, cos, sin };
}
const PLAN_STFT = fftPlan(WIN), ACF_FFT = 4096, PLAN_ACF = fftPlan(ACF_FFT);

function fft(re, im, { n, rev, cos, sin }) {
  for (let i = 0; i < n; i++) {
    const j = rev[i];
    if (j > i) { const r = re[i], m = im[i]; re[i] = re[j]; im[i] = im[j]; re[j] = r; im[j] = m; }
  }
  for (let i = 0; i < n; i += 2) {  // 第一级的旋转因子都是 1，不用乘
    const a = re[i], b = re[i + 1], c = im[i], d = im[i + 1];
    re[i] = a + b; re[i + 1] = a - b; im[i] = c + d; im[i + 1] = c - d;
  }
  for (let len = 4; len <= n; len <<= 1) {
    const half = len >> 1, stride = n / len;
    for (let base = 0; base < n; base += len) {
      for (let j = 0, w = 0; j < half; j++, w += stride) {
        const c = cos[w], s = sin[w], a = base + j, b = a + half;
        const rb = re[b], ib = im[b], ra = re[a], ia = im[a];
        const tr = rb * c + ib * s, ti = ib * c - rb * s;
        re[b] = ra - tr; im[b] = ia - ti; re[a] = ra + tr; im[a] = ia + ti;
      }
    }
  }
}

// 周期 Hann 窗，相位和 scipy.signal.get_window("hann", 1024) 一样取自 linspace(-π, π, 1025)。窗和是 512。
const WINDOW = new Float64Array(WIN);
for (let n = 0; n < WIN; n++) WINDOW[n] = 0.5 + 0.5 * Math.cos(n * (2 * Math.PI / WIN) - Math.PI);
const HZ = 1 / (WIN * (1 / SR));  // 频率轴上相邻 bin 的间距，算法同 numpy.fft.rfftfreq

// 解码成 22050 Hz 单声道，再除以峰值。
function decode(file) {
  const run = spawnSync("ffmpeg", ["-v", "error", "-nostdin", "-i", file, "-vn", "-ac", "1", "-ar", String(SR), "-f", "f32le", "-"], { env: mediaEnvironment(), maxBuffer: 256 << 20, windowsHide: true });
  if (run.error?.code === "ENOENT") throw Error("没有找到可运行的 ffmpeg，请先安装完整版 FFmpeg 并把 bin 目录加进 PATH。");
  if (run.error?.code === "ENOBUFS") throw Error("音频超过约 50 分钟，无法一次解码：" + file);
  if (run.error) throw Error("无法运行 ffmpeg（" + run.error.code + "）：" + file);
  const detail = String(run.stderr).split(/\r?\n/).map(line => line.replace(/\[[^\]]*\] /, "").trim()).filter(Boolean).slice(0, 2).join("；").slice(0, 240);
  requireValue(run.status === 0, "无法解码音频 " + file + "：" + (detail || "ffmpeg 没有给出原因"));
  const raw = run.stdout, count = raw.length >> 2;
  // ffmpeg 输出的是小端 float32，直接按 4 字节一份读，不必逐个字节拼。
  const view = raw.byteOffset % 4 ? new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length)) : new Float32Array(raw.buffer, raw.byteOffset, count);
  const x = new Float64Array(count);
  let peak = 0;
  for (let i = 0; i < count; i++) peak = Math.max(peak, Math.abs(view[i]));
  if (peak > 0) for (let i = 0; i < count; i++) x[i] = view[i] / peak;
  else x.set(view);
  return x;
}

// 短时谱幅度 S[bin * frames + t] = log1p(1000·|Z|)。分帧、加窗和缩放同 scipy.signal.stft(x, SR, "hann", 1024, 768, boundary=None, padded=False)：
// 第 t 帧盖住样本 [256t, 256t+1024)，结果除以窗和。
function spectrum(x) {
  const frames = Math.max(0, 1 + Math.floor((x.length - WIN) / HOP));
  const S = new Float64Array(BINS * frames), re = new Float64Array(WIN), im = new Float64Array(WIN);
  for (let t = 0; t < frames; t += 2) {
    // 相邻两帧的实信号拼成一帧复信号，只做一次 FFT：偶数帧的谱是 (X[k] + conj(X[N-k]))/2，奇数帧的谱是 (X[k] - conj(X[N-k]))/2i。
    const even = t * HOP, pair = t + 1 < frames;
    for (let n = 0; n < WIN; n++) { re[n] = x[even + n] * WINDOW[n]; im[n] = x[even + HOP + n] * WINDOW[n]; }
    if (!pair) im.fill(0);
    fft(re, im, PLAN_STFT);
    for (let k = 0; k < BINS; k++) {
      const l = WIN - k & WIN - 1, xr = re[k], xi = im[k], yr = re[l], yi = im[l];
      S[k * frames + t] = Math.log1p(1000 * Math.sqrt((xr + yr) * (xr + yr) + (xi - yi) * (xi - yi)) / 1024);
      if (pair) S[k * frames + t + 1] = Math.log1p(1000 * Math.sqrt((xi + yi) * (xi + yi) + (xr - yr) * (xr - yr)) / 1024);
    }
  }
  return { S, frames };
}

// 三个频带各自的谱通量：每帧比上一帧涨了多少，只算涨的部分。依次是 f<150、150≤f<2000、f≥2000 Hz。
function bandFlux(S, frames) {
  const flux = [new Float64Array(frames), new Float64Array(frames), new Float64Array(frames)];
  for (let bin = 0; bin < BINS; bin++) {
    const hz = bin * HZ, out = flux[hz < 150 ? 0 : hz < 2000 ? 1 : 2], row = bin * frames;
    for (let t = 1; t < frames; t++) { const rise = S[row + t] - S[row + t - 1]; if (rise > 0) out[t] += rise; }
  }
  return flux;
}

// 起音包络：三个频带各除以自己的标准差后取平均。
function onsetSignal(flux) {
  const scaled = flux.map(band => { const sd = std(band) + 1e-12; return band.map(v => v / sd); });
  return scaled[0].map((v, t) => ((v + scaled[1][t]) + scaled[2][t]) / 3);
}

// 按窗口平均的自相关估速度；半速和倍速的候选一起算分。
function tempo(onset) {
  const n = onset.length, center = npSum(onset) / n, o = onset.map(v => v - center);
  const win = Math.trunc(12 * FPS), maxLag = Math.trunc(FPS * 60 / 25);
  const re = new Float64Array(ACF_FFT), im = new Float64Array(ACF_FFT);
  let acf = new Float64Array(maxLag + 1), count = 0;
  for (let start = 0; start < Math.max(1, n - win + 1); start += Math.trunc(2 * FPS)) {
    if (n - start < win) continue;
    re.fill(0); im.fill(0); re.set(o.subarray(start, start + win));
    fft(re, im, PLAN_ACF);
    for (let k = 0; k < ACF_FFT; k++) { re[k] = re[k] * re[k] + im[k] * im[k]; im[k] = 0; }
    // 功率谱是实数，再做一次正变换、取实部就是逆变换（差一个长度因子）。补零到 4096 ≥ 2·窗长-1，和 numpy 补到 2066 等价。
    fft(re, im, PLAN_ACF);
    for (let lag = 0; lag <= maxLag; lag++) acf[lag] += re[lag] / ACF_FFT;
    count++;
  }
  if (!count) {  // 不到一个窗口：整段直接算
    acf = new Float64Array(Math.min(maxLag + 1, n));
    for (let lag = 0; lag < acf.length; lag++) { let sum = 0; for (let i = 0; i + lag < n; i++) sum += o[i] * o[i + lag]; acf[lag] = sum; }
  }
  const last = acf.length - 1, windows = count || 1, step = (BPM_RANGE[1] - BPM_RANGE[0]) / 2000;
  for (let lag = 0; lag <= last; lag++) acf[lag] = acf[lag] / windows / Math.max(win - lag, 1);  // 无偏：长滞后用到的样本少
  const sample = lag => {  // np.interp
    const low = Math.floor(lag);
    return low >= last ? acf[last] : (acf[low + 1] - acf[low]) * (lag - low) + acf[low];
  };
  const scores = new Float64Array(2001);
  let top = 0;
  for (let i = 0; i < scores.length; i++) {
    const bpm = BPM_RANGE[0] + i * step, lag = FPS * 60 / bpm, bend = Math.log2(bpm / BPM_PRIOR) / 0.9;
    scores[i] = (sample(lag) + 0.5 * sample(2 * lag) + 0.5 * sample(lag / 2)) * (0.6 + 0.4 * Math.exp(-0.5 * (bend * bend)));
    if (scores[i] > scores[top]) top = i;
  }
  let best = BPM_RANGE[0] + top * step;
  if (0 < top && top < scores.length - 1) {  // 抛物线插值细化
    const a = scores[top - 1], b = scores[top], c = scores[top + 1], denom = a - 2 * b + c;
    if (denom !== 0) best = best + 0.5 * (a - c) / denom * step;
  }
  return best;
}

// 动态规划跟拍（Ellis 2007）：拍点落在起音强的位置，同时相邻拍点的间隔尽量接近一拍。
function trackBeats(onset, period) {
  const n = onset.length, width = iround(0.4 * FPS) | 1;
  // 减去局部均值（同 np.convolve 的 same 模式：两端按 0 补，分母不变），负的截成 0。
  const local = new Float64Array(n), inv = 1 / width;
  for (let i = 0; i < width; i++) {
    const shift = i - (width - 1) / 2;
    for (let j = Math.max(0, -shift); j < Math.min(n, n - shift); j++) local[j] += inv * onset[j + shift];
  }
  const o = onset.map((v, j) => Math.max(v - local[j], 0)), sd = std(o);
  if (sd > 0) for (let j = 0; j < n; j++) o[j] /= sd;
  const score = new Float64Array(n), back = new Int32Array(n).fill(-1);
  const lo = iround(period * 0.5), hi = iround(period * 2.0);
  for (let t = 0; t < n; t++) {
    const first = Math.max(0, t - hi), last = Math.max(0, t - lo);
    if (last <= first) { score[t] = o[t]; continue; }
    let best = -Infinity, from = first;
    for (let m = first; m < last; m++) {
      const log = Math.log((t - m) / period), value = score[m] - TIGHTNESS * (log * log);
      if (value > best) { best = value; from = m; }
    }
    score[t] = o[t] + best;
    back[t] = from;
  }
  let t = 0;
  for (let i = 1; i < n; i++) if (score[i] > score[t]) t = i;
  const beats = [];
  for (; t >= 0; t = back[t]) beats.push(t);
  return beats.reverse();
}

// 拍点对等间隔直线做拟合：返回周期、相位、残差标准差和留下的比例。两参数的最小二乘直接解，先减均值免得大数相消。
function fitGrid(times, period) {
  const n = times.length, k = new Float64Array(n), resid = new Float64Array(n);
  for (let i = 1; i < n; i++) k[i] = k[i - 1] + iround((times[i] - times[i - 1]) / period);
  let good = new Uint8Array(n).fill(1), slope = period, intercept = times[0];
  for (let pass = 0; pass < 3; pass++) {
    let count = 0, mk = 0, mt = 0;
    for (let i = 0; i < n; i++) if (good[i]) { count++; mk += k[i]; mt += times[i]; }
    mk /= count; mt /= count;
    let sxx = 0, sxy = 0;
    for (let i = 0; i < n; i++) if (good[i]) { sxx += (k[i] - mk) * (k[i] - mk); sxy += (k[i] - mk) * (times[i] - mt); }
    slope = sxx ? sxy / sxx : 0;
    intercept = mt - slope * mk;
    const kept = [];
    for (let i = 0; i < n; i++) { resid[i] = times[i] - (intercept + slope * k[i]); if (good[i]) kept.push(resid[i]); }
    const limit = Math.max(FIT_TOL, 2.5 * std(Float64Array.from(kept)));
    for (let i = 0; i < n; i++) good[i] = Math.abs(resid[i]) < limit ? 1 : 0;
  }
  const keptResid = resid.filter((_, i) => good[i]);
  return [slope, ((intercept % slope) + slope) % slope, std(keptResid), keptResid.length / n];
}

// 每个拍子的音级能量分布（12 维），用来看和弦在哪一拍换。
function beatChroma(S, frames, beatsT) {
  const names = new Int8Array(BINS);
  for (let bin = 0; bin < BINS; bin++) names[bin] = (iround(12 * Math.log2(bin * HZ / 440.0)) % 12 + 12) % 12;
  return Array.from(beatsT, (t, i) => {
    const end = i + 1 < beatsT.length ? beatsT[i + 1] : t + 0.6;
    const a = Math.trunc(t * FPS), b = Math.min(frames, Math.max(a + 1, Math.trunc(end * FPS)));
    const row = new Float64Array(12);
    for (let bin = 3; bin < BINS; bin++) row[names[bin]] += npSum(S, bin * frames + a, bin * frames + b);  // 第 3 个 bin 起才是 55 Hz 以上
    const norm = Math.sqrt(npSum(row.map(v => v * v))) + 1e-9;
    return row.map(v => v / norm);
  });
}

// 每一拍前后 4 帧里最强的起音。
function fluxAt(env, t) {
  const i = iround((t * SR - WIN / 2) / HOP);
  let top = 0;
  for (let j = Math.max(0, i - 4); j < Math.min(env.length, i + 5); j++) top = Math.max(top, env[j]);
  return top;
}

// 每一拍的三种重音线索，各自除以第 95 百分位：低频起音（底鼓）、中高频起音（军鼓、镲）、前一拍到这一拍的和弦变化。
function accents(beatsT, flux, chroma) {
  const n = beatsT.length, low = beatsT.map(t => fluxAt(flux[0], t)), high = beatsT.map(t => fluxAt(flux[2], t)), change = new Float64Array(n);
  for (let i = 1; i < n; i++) change[i] = 1.0 - npSum(chroma[i].map((v, k) => v * chroma[i - 1][k]));
  return [low, high, change].map(v => { const scale = percentile(v, 95) + 1e-9; return v.map(x => x / scale); });
}

// 小节第一拍：底鼓最重的一拍，参考中高频起音和和弦变化。返回拍位序号、最强和次强的比值。
function downbeat(beatsT, flux, chroma, meter) {
  const [low, high, change] = accents(beatsT, flux, chroma), scores = [];
  for (let phase = 0; phase < meter; phase++) {
    const values = [];
    for (let i = phase; i < beatsT.length; i += meter) values.push(1.5 * low[i] + 0.5 * high[i] + 2.0 * change[i]);
    scores.push(values.length >= 2 ? mean(Float64Array.from(values)) : 0.0);
  }
  let best = 0;
  for (let phase = 1; phase < meter; phase++) if (scores[phase] > scores[best]) best = phase;
  return [best, scores[best] / Math.max(...scores.filter((_, phase) => phase !== best), 1e-9)];
}

// 三拍子和四拍子比：重音序列隔 3、6、9 拍的自相关，对隔 4、8 拍的。分不清时按四拍子。
function pickMeter(beatsT, flux, chroma) {
  const [low, high, change] = accents(beatsT, flux, chroma), n = low.length, series = low.map((v, i) => (v + 0.5 * high[i]) + 2.0 * change[i]);
  const center = npSum(series) / n;
  for (let i = 0; i < n; i++) series[i] -= center;
  const variance = mean(series.map(v => v * v)) + 1e-9;
  const acf = lag => {
    if (n <= lag + 8) return 0.0;
    const products = new Float64Array(n - lag);
    for (let i = 0; i < products.length; i++) products[i] = series[i] * series[i + lag];
    return mean(products) / variance;
  };
  const three = mean(Float64Array.from([acf(3), acf(6), acf(9)])), four = mean(Float64Array.from([acf(4), acf(8)]));
  // 三拍子要拿到明显为正、且明显高于四拍子的分才算；流行和电影配乐绝大多数是四拍子。
  const meter = three > 0.25 && three > 1.25 * four ? 3 : 4;
  return [meter, ...downbeat(beatsT, flux, chroma, meter)];
}

// 每个拍点和左右两个拍点中点的偏差（毫秒）的中位数：速度会漂时，它才说明拍点准不准。
function localResidual(beatsT, period) {
  const gaps = diff(beatsT).map(g => g / period), errors = [];
  for (let i = 1; i < beatsT.length - 1; i++) if (Math.abs(gaps[i - 1] - 1) < 0.15 && Math.abs(gaps[i] - 1) < 0.15) errors.push(Math.abs(beatsT[i] - (beatsT[i - 1] + beatsT[i + 1]) / 2));
  return errors.length ? median(errors) * 1000 : 999.0;
}

// 拍点处的起音是拍子中间的多少倍：倍数越高，拍点越明显。每个位置取前后一帧里最强的起音，
// 并且把拍点整体前后挪 ±0.12 秒取最高分，所以这是拍点“附近”的起音强度。
function pulseRatio(onset, seconds, beats) {
  const inner = beats.filter(t => t > 0.6 && t < seconds - 0.6);
  if (inner.length < 2) return 0;
  const average = shift => mean(Float64Array.from(inner, t => {
    const i = iround(((t + shift) * SR - WIN / 2) / HOP);
    let top = 0;
    for (let j = Math.max(0, i - 1); j < Math.min(onset.length, i + 2); j++) top = Math.max(top, onset[j]);
    return top;
  }));
  let top = -Infinity;
  for (let k = 0; -0.12 + k * (HOP / SR) < 0.1201; k++) top = Math.max(top, average(-0.12 + k * (HOP / SR)));
  return top / (average(median(diff(inner)) / 2) + 1e-9);
}

// 拍点该往前后挪多少。每个位置取前后一帧里最强的起音，最高分是一片平台而不是一个尖；跟拍跟出来的拍点常落在
// 平台的末端，比鼓点的攻击晚几十毫秒。所以把拍点整体前后挪 ±0.12 秒打分，取最高那一段平台的中心作为修正量（秒）。
function plateauLag(onset, seconds, beats) {
  const inner = beats.filter(t => t > 0.6 && t < seconds - 0.6);
  if (inner.length < 2) return 0;
  const average = shift => mean(Float64Array.from(inner, t => {
    const i = iround(((t + shift) * SR - WIN / 2) / HOP);
    let top = 0;
    for (let j = Math.max(0, i - 1); j < Math.min(onset.length, i + 2); j++) top = Math.max(top, onset[j]);
    return top;
  }));
  const lags = [], scores = [];
  for (let k = 0; -0.12 + k * (HOP / SR) < 0.1201; k++) { lags.push(-0.12 + k * (HOP / SR)); scores.push(average(lags[k])); }
  const top = Math.max(...scores);
  return mean(Float64Array.from(lags.filter((_, i) => scores[i] >= top - 1e-6)));
}

const unusable = reason => ({ usable: false, use: "bed", reason, bpm: null, beatsPerBar: null, beats: [], bars: [], grid: null, localResidualMs: null, consistency: null, gridResidualMs: null, downbeatConfidence: null, pulse: null, lag: null });

// 量一首曲子。use 为 snap 表示拍点可以直接拿来卡点，bed 表示只适合铺底；beats、bars 是相对文件开头的秒数。
export function analyzeBeats(file) {
  const x = decode(file), { S, frames } = spectrum(x);
  if (frames < 1) return unusable("音频太短");
  const flux = bandFlux(S, frames), onset = onsetSignal(flux);
  const beats = trackBeats(onset, FPS * 60 / tempo(onset));
  const beatsT = Float64Array.from(beats, b => (b * HOP + WIN / 2) / SR + ONSET_BIAS);
  if (beatsT.length < 8) return unusable("拍点太少");
  const period = median(diff(beatsT));
  const [slope, phase, residual, keep] = fitGrid(beatsT, period);
  const gaps = diff(beatsT).map(g => g / period);
  const consistency = gaps.filter(g => Math.abs(g - iround(g)) < 0.1).length / gaps.length;
  const chroma = beatChroma(S, frames, beatsT);
  // 之后“高频”指中频和高频合在一起。
  flux[2] = flux[2].map((v, i) => v + flux[1][i]);
  const [meter, phaseIndex, ratio] = pickMeter(beatsT, flux, chroma);
  const local = localResidual(beatsT, period);
  const use = local <= 25 && consistency >= 0.95 && beatsT.length >= 40 ? "snap" : "bed";
  const steady = residual <= FIT_TOL && keep >= 0.9;
  let bars = beatsT.filter((_, i) => (i - phaseIndex) % meter === 0);
  if (steady) bars = bars.map(t => phase + iround((t - phase) / slope) * slope);  // 速度稳定时小节线取拟合直线上的点，比单个拍点稳
  return {
    usable: use === "snap",
    use,
    bpm: round(60 / slope, 2),
    beatsPerBar: meter,
    beats: Array.from(beatsT, t => round(t, 4)),
    bars: Array.from(bars, t => round(t, 4)),
    grid: steady ? "steady" : "drifting",
    localResidualMs: round(local, 1),
    consistency: round(consistency, 3),
    gridResidualMs: round(residual * 1000, 1),
    downbeatConfidence: round(ratio, 3),
    pulse: round(pulseRatio(onset, x.length / SR, beatsT), 2),
    // beats 和 bars 是跟拍得到的原始时间；要把它们挪到鼓点的攻击上，加上 lag（见 plateauLag）。
    lag: round(plateauLag(onset, x.length / SR, beatsT), 4),
  };
}

// 拍点处的起音是拍子中间的多少倍（见上）。x 是解码后的单声道信号，也可以直接给音频文件；beats 是拍点的秒数。
export function onsetRatio(x, beats) {
  const signal = typeof x === "string" ? decode(x) : x;
  const { S, frames } = spectrum(signal);
  return pulseRatio(onsetSignal(bandFlux(S, frames)), signal.length / SR, Float64Array.from(beats));
}

// 作为脚本直接运行时才处理命令行；被别的脚本 import 时 argv[1] 是那个脚本（或者根本不是路径），什么都不做。
if (process.argv[1] && existsSync(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const [file, ...flags] = process.argv.slice(2);
  try {
    requireValue(file && flags.every(flag => flag === "--json"), "用法：node beats.mjs <音频> [--json]");
    const result = analyzeBeats(file);
    if (flags.includes("--json")) console.log(JSON.stringify(result));
    else if (!result.usable && result.bpm == null) console.log(result.reason + "，不做卡点。");
    else {
      const fixed = (value, digits) => value.toFixed(digits);
      console.log(fixed(result.bpm, 2) + " BPM，每小节 " + result.beatsPerBar + " 拍，共 " + result.beats.length + " 个拍点、" + result.bars.length + " 根小节线，速度" + (result.grid === "steady" ? "稳定" : "在漂") +
        "，局部残差 " + fixed(result.localResidualMs, 1) + " ms，拍点一致率 " + fixed(result.consistency, 3) + "，强拍把握 " + fixed(result.downbeatConfidence, 3) + "，起音倍数 " + fixed(result.pulse, 2) +
        "，拍点修正 " + (result.lag * 1000).toFixed(0) + " ms；" + (result.usable ? "可以卡点" : "只适合铺底"));
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
