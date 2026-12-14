# 旧版 Liquid Glass · 折光手册

这里保留早期的六层成像规范、演示与当时的验收记录。为现有项目使用新版时，请回到 [Liquid Glass Fidelity](../README.md)。本目录可整体移走，当前技能和六页演示的运行、构建与校验都不依赖它。

| 内容 | 什么时候需要 |
| --- | --- |
| [直接打开折光手册](直接打开-折光手册.html) · [网页源码入口](web/index.html) | 回看早期演示或复测旧页面 |
| [旧技能说明](liquid-glass/SKILL.md) · [旧测试记录](qa/README.md) | 追溯历史材料标准和校准方法。旧数据不代表当前 Fidelity 的效果。 |
| [0.1.0 离线包](liquidglass-skill-0.1.0.tgz) · [0.2.0 离线包](liquidglass-skill-0.2.0.tgz) | 复现旧项目的安装环境。它们安装的技能名是 `liquid-glass`。 |
| `package.json`、`bin/`、`tools/`、`LICENSE` | 维护旧版 CLI、重新打包或生成历史样张 |
| [桌面截图](media/hero.png) · [手机截图](media/mobile.png) · [动图](media/specimen.gif) · [视频](media/specimen.mp4) | 查看旧网页的实际录制效果 |

## 复查旧版

以本目录 `legacy/` 为工作目录。查看版本和帮助不会安装技能。数值复查需要 Python 和 Pillow。

```sh
node bin/liquidglass-skill.cjs --version
node bin/liquidglass-skill.cjs --help
python -B liquid-glass/scripts/check_clarity.py qa/clarity-manifest.json
```

[早期安装说明](tools/npm-README.md)适用于旧版 npm 包。重建旧包可在本目录的副本中运行 `python -B tools/pack-npm.py`，需要 Node.js 22+ 与 npm 10+。该操作会写入同名 `.tgz` 文件。

[归档校验值](SHA256SUMS)以本目录为起点。保留目录结构，旧版工具才能找到对应的网页、素材和记录。
