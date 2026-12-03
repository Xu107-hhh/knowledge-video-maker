# 随包配乐

不写 `score` 的工程会自动用这里的一首曲子，渲染时 `scripts/project.mjs` 把选中的 MP3 复制进工程的 `.knowledge-video/music/`。`catalog.json` 记着每首的出处、拍点和小节线，`scripts/score.mjs` 靠它选曲、对齐镜头和压低配乐。

| 文件 | 曲名 | 取原曲 | 增益 |
| --- | --- | --- | --- |
| `eclipse.mp3` | Eclipse | 0:24.03 起约 101 秒 | −4.0 dB |
| `electric-dreams.mp3` | Electric Dreams | 0:13.65 起约 101 秒 | −1.6 dB |
| `neon.mp3` | Neon | 0:33.01 起约 101 秒 | −1.3 dB |
| `sanctuary.mp3` | Sanctuary | 0:39.60 起约 101 秒 | −1.0 dB |
| `in-development.mp3` | In Development | 0:02.29 起约 101 秒 | −5.1 dB |
| `intervention.mp3` | Intervention | 0:23.10 起约 101 秒 | −1.4 dB |
| `felicity.mp3` | Felicity | 0:36.71 起约 101 秒 | −1.1 dB |
| `simplicity.mp3` | Simplicity | 0:34.17 起约 101 秒 | −2.3 dB |
| `discovery.mp3` | Discovery | 0:47.68 起约 101 秒 | +0.1 dB |
| `childhood.mp3` | Childhood | 0:10.87 起约 101 秒 | +0.7 dB |

## 来源和许可

十首都由 Scott Buckley 创作，取自他的曲库 <https://www.scottbuckley.com.au/library/>，采用 [Creative Commons Attribution 4.0 International（CC BY 4.0）](https://creativecommons.org/licenses/by/4.0/)。每个曲目页的说明是：可免费用于任何项目（包括商业项目），条件是署名。署名格式是作者给定的：

```
'Eclipse' by Scott Buckley - released under CC-BY 4.0. www.scottbuckley.com.au
```

每首的页面：<https://www.scottbuckley.com.au/library/eclipse/>（把 `eclipse` 换成表里的文件名就是其余九首）。

这些 MP3 是原曲的片段，属于许可里的“修改版”：只截取了一段、整体调了增益、转成 160 kbps 的 MP3，没有其他改动。许可允许把它们随本技能再分发，条件是保留署名、附上许可链接、注明改动。`scripts/project.mjs` 会把这三项自动写进每个工程的 `SOURCES.md`；发布成片时把那一行署名写进简介或文案。打包时 `catalog.json` 和这份说明要和 MP3 放在一起，不要漏掉。

作者靠 Patreon 和付费授权支持创作。这里只放片段，不放整曲；要更多曲目或不能署名的场合，到他的网站购买授权。

## 拍点和小节线

`catalog.json` 里每首的 `beats` 和 `bars` 是拍点和小节线的时间，从片段开头算起，单位秒。它们由 `tools/music/分析曲目.py` 量出：谱通量找起音，自相关估速度，动态规划跟拍，再用底鼓、军鼓和和弦变化判断哪一拍是小节第一拍。在合成的 100 BPM 测试音上，拍点误差均值 1.3 毫秒、标准差 3.3 毫秒。

每首另有两个量出来的标签：`pulse` 是拍点的明显程度（拍点处的起音是拍子中间的多少倍，3 为强、2 为中、1 为弱）；`themes` 和 `moods` 是按作者的曲名说明和速度人工标的。自动选曲只用 `themes`、`seconds` 和标题。

## 重新生成

需要 Python 3.11 及以上，带 numpy、scipy、Pillow，以及 FFmpeg。工具在 `tools/music/`，说明见那里的 `README.md`。简单说：下载整曲，用 `分析曲目.py` 量出拍点和建议的片段，用 `剪片段.py` 剪出片段并归一响度，用 `合成曲库.js` 写出 `catalog.json`。改了曲库后重渲一个没写 `score` 的工程，核对 `SOURCES.md` 里的署名和切点。
