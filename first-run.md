# 在 Windows 上使用

需要 Node.js 22 或更新版本及 npm、包含 H.264 编码器的完整 FFmpeg 与 ffprobe。首次渲染需要联网下载 HyperFrames 的固定版本及浏览器依赖。第一次渲染夜景或带配乐的片子时，还会取回一份约 24 MB 的素材包（随包字体和配乐）：先走你配置的 npm 源，取不到再从 GitHub 的发布附件取，存在用户目录里，只需取一次。取不回时片子照常出，只是夜景用本机字体、不加配乐，联网后运行 `node scripts/assets.mjs` 补上。完全离线的机器，把素材包的 tgz 文件交给使用者，再把环境变量 `KNOWLEDGE_VIDEO_ASSETS_PACKAGE` 指向它。文字编导用你自己的 agent 会话，在 Codex 里实测过。

1. 在准备存放作品的项目目录下创建 `.agents/skills`，把本仓库的整个 `knowledge-video-maker` 文件夹放到这里：`git clone` 下来后移进来，或下载 ZIP 解压后移进来。检查 `.agents/skills/knowledge-video-maker/SKILL.md` 能打开。
2. 用你平时的 agent 打开该项目，新建对话，输入下面任意一句，agent 会为每期单独建工程并运行渲染。下面的 `$knowledge-video-maker` 是 Codex 的写法；其他 agent 换成它调用技能的方式，例如直接说「用 knowledge-video-maker 技能」。

> 用 $knowledge-video-maker，把随包的《它在听吗》示例复制到我的工程里，先出样片。

> 用 $knowledge-video-maker，面向中学生，按我附的讲义做一条竖屏全片，署名用我的笔名。

> 用 $knowledge-video-maker 做带普通话旁白的版本。每镜先写能讲清原因的一两句口语，给需要观察的画面留出停顿，导出后检查声音。

> 把第三镜里关于观看时长的判断收窄到所引原文能支持的范围，修改该镜后导出全片。

样片和全片分别在这期工程的 `out/preview.mp4` 和 `out/full.mp4`，出处在 `SOURCES.md`，分镜在 `film.json`。要交给其他人继续改，复制整个工程目录（包括素材和记录生成状态的隐藏目录）。

如果工具提示找不到编码器，可在 PowerShell 分别执行 `ffmpeg -version` 与 `ffprobe -version`。已装好完整发行版时，在当前终端将其 `bin` 目录添加到 PATH 后重试。纸面主题使用本地系统中文字体，推荐 Microsoft YaHei；夜景主题默认用素材包里的思源宋体和思源黑体，素材包没取到时退回本机字体。成片默认带一首随包配乐（CC BY 4.0，可商用），工程里的 `SOURCES.md` 会写好署名行，发布时把它带进简介；也可以把自己的音乐放进工程替换，使用权限自行确认。

也可将安装目录中同时含这两个程序的 `bin` 绝对路径写到 `%LOCALAPPDATA%\knowledge-video-maker\ffmpeg-bin.txt`，单行 UTF-8。此设置只用于本技能启动的渲染进程。

Windows 安装了简体中文桌面语音时，可以用 `scripts/narrate.mjs` 按镜合成，也可加 `--subtitles` 逐句对齐字幕。选择小米 MiMo 时使用 `--subtitles --mimo`，并在当前环境配置 `MIMO_API_KEY`。已有录音或其他获准使用的旁白，填入 `film.json` 的 `narration`。月相演示使用本机另行安装的 OpenBMB VoxCPM2，模型权重需单独取得。 [MiMo 配音](references/film-format.md#分句字幕和画面高亮) · [VoxCPM2](https://github.com/OpenBMB/VoxCPM)

## 来源与依赖

随包提供本项目编写的编导流程、分镜生成脚本和原创图形。《它在听吗？》中公开材料的链接与引用位置在示例的 `film.json` 内。脚本通过 npm 调用 HyperFrames CLI 0.9.96，开源核心采用 Apache License 2.0。FFmpeg、浏览器和模型由本机环境提供。夜景主题用的思源宋体和思源黑体（Noto Serif SC、Noto Sans SC，取自 github.com/google/fonts）的子集，采用 SIL Open Font License 1.1；随包配乐取自 Scott Buckley 的曲库，采用 Creative Commons Attribution 4.0，每首是原曲的片段并调了响度。这两样在素材包 `knowledge-video-maker-assets` 里，许可原文、署名格式和改动记录也在那里。可选的音效（`"sfx": true`）由随包脚本合成，不含采样。[HyperFrames 许可证](https://github.com/heygen-com/hyperframes/blob/main/LICENSE) · [FFmpeg 许可说明](https://ffmpeg.org/legal.html) · [思源宋体许可](https://github.com/google/fonts/blob/main/ofl/notoserifsc/OFL.txt) · [思源黑体许可](https://github.com/google/fonts/blob/main/ofl/notosanssc/OFL.txt) · [配乐许可](https://creativecommons.org/licenses/by/4.0/)
