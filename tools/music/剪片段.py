# 从整曲里剪出底乐片段：从分析给的小节线起剪，固定增益归一到 -16 LUFS（不压动态），压成 160 kbps 的 MP3，
# 再量出片段自己的拍点和小节线（相对片段开头），写成曲库条目。
# 用法：python -I 剪片段.py <分析曲目.py 所在目录> <整曲.mp3> <分析.json> <输出.mp3> <输出条目.json> [起点秒，覆盖分析建议] [长度秒=101]
import json
import os
import re
import subprocess
import sys

import numpy as np

sys.path.insert(0, os.path.abspath(sys.argv[1]))
import 分析曲目 as A  # noqa: E402

TOOLS, source, analysis_path, out_mp3, out_json = sys.argv[1:6]
override = float(sys.argv[6]) if len(sys.argv) > 6 and sys.argv[6] != "-" else None
length = float(sys.argv[7]) if len(sys.argv) > 7 else 101.0
TAIL = 1.0      # 多留一秒，影片末尾两秒的淡出不会用到文件之外
TARGET_LUFS = -16.0
TRUE_PEAK_DB = -2.0   # 留出 MP3 编码后的峰值浮动

TAGS = {
    "eclipse": dict(title="Eclipse", themes=["night"], moods=["深度", "热点", "忧郁"], energy=3, note="鼓、电钢琴和弦乐，带律动"),
    "electric-dreams": dict(title="Electric Dreams", themes=["night"], moods=["科技", "未来", "复古"], energy=3, note="平顺的合成器浪潮"),
    "neon": dict(title="Neon", themes=["night"], moods=["科技", "夜色", "数据"], energy=3, note="80 年代电子，琶音"),
    "sanctuary": dict(title="Sanctuary", themes=["night"], moods=["悬疑", "神秘", "政策"], energy=2, note="钢琴、弦乐和合成器，悬念感"),
    "in-development": dict(title="In Development", themes=["night"], moods=["趋势", "商业", "政策"], energy=4, note="现代管弦加鼓点，有推进感"),
    "intervention": dict(title="Intervention", themes=["night"], moods=["严肃", "调查", "暗色"], energy=2, note="暗色钢琴铺底，适合压在人声下面"),
    "felicity": dict(title="Felicity", themes=["paper"], moods=["温情", "希望", "人物"], energy=3, note="轻快钢琴与曼陀林"),
    "simplicity": dict(title="Simplicity", themes=["paper"], moods=["日常", "轻松", "教学"], energy=3, note="流行钢琴，轻喜剧感"),
    "discovery": dict(title="Discovery", themes=["paper", "night"], moods=["探索", "突破", "成就"], energy=4, note="管弦加琶音，向前推进"),
    "childhood": dict(title="Childhood", themes=["paper"], moods=["成长", "回忆", "教育"], energy=2, note="钢琴与弦乐"),
}


def run(args):
    done = subprocess.run(args, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if done.returncode != 0:
        raise SystemExit(done.stderr[-1500:])
    return done.stderr


def measure(path, start=None, dur=None):
    args = ["ffmpeg", "-hide_banner", "-nostats"]
    if start is not None:
        args += ["-ss", f"{start:.4f}", "-t", f"{dur:.4f}"]
    args += ["-i", path, "-af", "ebur128=peak=true", "-f", "null", "-"]
    text = run(args)
    block = text[text.rfind("Summary:"):]
    grab = lambda pattern: float(re.search(pattern, block).group(1))
    return grab(r"I:\s*(-?[\d.]+)\s*LUFS"), grab(r"Peak:\s*(-?[\d.]+)\s*dBFS"), grab(r"LRA:\s*(-?[\d.]+)\s*LU")


def stamp(seconds):
    return f"{int(seconds // 60)}:{seconds % 60:05.2f}"


analysis = json.load(open(analysis_path, encoding="utf-8"))
track_id = os.path.basename(source)[:-4]
start = override if override is not None else analysis["excerpt"]["start"]
lufs, peak, lra = measure(source, start, length)
gain = TARGET_LUFS - lufs
filters = [f"volume={gain:.2f}dB"]
# 增益后的真峰值超线才加限幅，只削超过的那几个点。
if peak + gain > TRUE_PEAK_DB:
    filters.append(f"alimiter=limit={10 ** (TRUE_PEAK_DB / 20):.4f}:level=false:attack=5:release=60")
run(["ffmpeg", "-v", "error", "-y", "-ss", f"{start:.4f}", "-t", f"{length + TAIL:.4f}", "-i", source, "-vn",
     "-af", ",".join(filters), "-ac", "2", "-c:a", "libmp3lame", "-b:a", "160k", "-write_xing", "1", out_mp3])
made_lufs, made_peak, made_lra = measure(out_mp3)
made_seconds = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", out_mp3], capture_output=True, text=True).stdout.strip())
# 拍点沿用整曲分析的结果（上下文更全），减去起点就是片段里的时间；再在片段上核对一遍对得齐不对。
beats = np.array([t - start for t in analysis["beats"] if 0 <= t - start < length])
bars = np.array([t - start for t in analysis["bars"] if 0 <= t - start < length])
lag, ratio = A.align(A.decode(out_mp3), beats)
if abs(lag) > 0.04 or ratio < 1.05:
    raise SystemExit(f"{track_id}：片段和拍点对不上（整体偏 {lag * 1000:+.1f} ms，拍点处起音是拍中的 {ratio:.2f} 倍），要查。")
# 整体偏移修进拍点：让拍点落在起音的峰上。
beats = beats + lag
bars = bars + lag
pulse = 3 if ratio >= 2 else 2 if ratio >= 1.3 else 1
entry = {
    "id": track_id,
    **TAGS.get(track_id, dict(title=track_id, themes=[], moods=[], energy=3, note="")),
    "file": os.path.basename(out_mp3),
    "url": "https://www.scottbuckley.com.au/library/" + track_id + "/",
    "seconds": round(made_seconds, 2),
    "bpm": analysis["bpm"],
    "beats_per_bar": analysis["beats_per_bar"],
    "pulse": pulse,
    "lufs": made_lufs,
    "true_peak_db": made_peak,
    "excerpt": {"from": stamp(start), "length": round(length, 1), "gain_db": round(gain, 2)},
    "beats": [round(float(t), 4) for t in beats],
    "bars": [round(float(t), 4) for t in bars],
    "check": {"source_lufs": lufs, "source_lra": lra, "made_lra": made_lra, "align_lag_ms": round(lag * 1000, 1), "onset_ratio": round(ratio, 2),
              "local_residual_ms": analysis["local_residual_ms"], "downbeat_confidence": analysis["downbeat_confidence"]},
}
with open(out_json, "w", encoding="utf-8") as handle:
    json.dump(entry, handle, ensure_ascii=False, indent=1)
print(f"{track_id:16s} 从 {stamp(start)} 剪 {length:.0f} s：原曲 {lufs} LUFS，增益 {gain:+.2f} dB → 片段 {made_lufs} LUFS / 峰 {made_peak} / LRA {made_lra}；"
      f"{analysis['bpm']} BPM，{len(beats)} 拍 {len(bars)} 小节；拍点处起音是拍中的 {ratio:.2f} 倍（拍点强度 {pulse}），整体偏 {lag * 1000:+.1f} ms 已修正")
