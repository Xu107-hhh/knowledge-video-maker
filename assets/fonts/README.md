# 随包字体

夜景主题（`theme: "night"`）的标题和正文用这里的字体。渲染时 `scripts/project.mjs` 把三个 woff2 复制进工程的 `.knowledge-video/fonts/`，所以买家本机装了什么中文字体，夜景的画面都一样。纸面主题不用它们，仍用本机字体。

| 文件 | 字体 | 字重 | 用在 |
| --- | --- | --- | --- |
| `NotoSerifSC-Black.woff2` | 思源宋体（Noto Serif SC） | 900 | 标题 |
| `NotoSansSC-Regular.woff2` | 思源黑体（Noto Sans SC） | 400 | 字幕、说明 |
| `NotoSansSC-Bold.woff2` | 思源黑体（Noto Sans SC） | 700 | 标签、数字 |

## 来源和许可

两个字体系列取自 Google Fonts 的开源仓库，采用 SIL Open Font License 1.1。三个 woff2 仍是按这份许可分发的字体文件，不随技能的其他内容改变许可。

- 思源宋体：<https://github.com/google/fonts/tree/main/ofl/notoserifsc>
- 思源黑体：<https://github.com/google/fonts/tree/main/ofl/notosanssc>

这里是原字体的子集，属于许可里的“修改版”。思源宋体的许可没有声明保留字体名；思源黑体的许可声明了保留字体名 `Source`，修改版不得再用它做字体名，这里的字体名仍是 Noto Sans SC。许可要求副本带上版权声明和许可原文，所以 `OFL-NotoSerifSC.txt`、`OFL-NotoSansSC.txt` 要和 woff2 放在一起，打包时不要漏掉。

## 字符范围

每个文件只保留 `chars.txt` 列出的字符：GB2312 的全部一、二级汉字（6763 个）和符号，加 ASCII 可见字符，共 7279 个。其中 91 个码位字体本身没有（几个希腊文旧码位、不可见控制符和冷门符号），所以实际字形略少。三个文件合计约 3.2 MB。

分镜里出现表外的字（生僻字、emoji、其他文字）时，浏览器会改用本机字体显示那一个字。版式不受影响，但那一笔的笔画风格会和其余文字不同。要避免这种情况，换成表内的常见写法。

## 重新生成

需要 [uv](https://docs.astral.sh/uv/)。从上面两个目录下载可变字体 `NotoSerifSC[wght].ttf` 和 `NotoSansSC[wght].ttf`，放进一个空目录，把下面的 `$F` 换成它的路径、`$W` 换成一个空的输出目录，然后在本目录执行：

```bash
uv run --no-project --with fonttools --with brotli python -I -m fontTools.varLib.instancer "$F/NotoSerifSC[wght].ttf" wght=900 -o "$W/NotoSerifSC-Black.ttf"
uv run --no-project --with fonttools --with brotli python -I -m fontTools.varLib.instancer "$F/NotoSansSC[wght].ttf" wght=400 -o "$W/NotoSansSC-Regular.ttf"
uv run --no-project --with fonttools --with brotli python -I -m fontTools.varLib.instancer "$F/NotoSansSC[wght].ttf" wght=700 -o "$W/NotoSansSC-Bold.ttf"
for n in NotoSerifSC-Black NotoSansSC-Regular NotoSansSC-Bold; do
  uv run --no-project --with fonttools --with brotli python -I -m fontTools.subset "$W/$n.ttf" --text-file=chars.txt --flavor=woff2 --output-file="$n.woff2" --no-hinting
done
```

先取单个字重，再按字符表子集化并压成 woff2。要增补字符就改 `chars.txt` 后重跑第二步。换用新版本的原字体后，用夜景主题重渲一遍已有工程，确认画面没有变化。
