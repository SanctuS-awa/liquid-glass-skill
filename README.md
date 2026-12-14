# Liquid Glass Fidelity

用真实底图做液态玻璃。拖动一枚按钮，让它经过文字、斜线和色块，观察按压时图案怎样弯折，松手后怎样复原。

**[打开六页演示](Liquid-Glass.html)**　·　**[下载 Skill](liquid-glass-fidelity.zip)**　·　[阅读技能说明](liquid-glass-fidelity/SKILL.md)　·　[查看实测与限制](RELEASE-NOTES.md)

## 我需要哪些文件？

| 你想做什么 | 需要保留什么 |
| --- | --- |
| 看效果、换壁纸、试手感 | 只要 [`Liquid-Glass.html`](Liquid-Glass.html)。保存到本机，用支持 WebGL 2 的 Chrome 或 Edge 打开。六个示例都在里面，可以断网用。 |
| 让 Codex 在项目中使用这套材质 | 下载 [`liquid-glass-fidelity.zip`](liquid-glass-fidelity.zip) 并解压，或者直接复制仓库里的 `liquid-glass-fidelity/`。两份内容相同，选一份即可。 |
| 把玻璃接到现有网页 | 从 Skill 导出 [Web 示例和模块](liquid-glass-fidelity/references/export.md)。最小接入见[按钮示例](liquid-glass-fidelity/assets/webgl2/host.html)。 |
| 修改引擎、维护演示或重新打包 | 保留当前源码、`tools/`、`media/` 和根目录文档及许可。旧版归档可独立存放。 |

## 先试一条蓝线

打开 [实验室](Liquid-Glass.html#lab)，选择「斜纹网格」和「清透」。按 **P** 保持按压，点玻璃右上方固定触点。按住 **Q** 再松开，沿着蓝线看它穿过玻璃中央时的走向。

| 按住 Q，关闭折射 | 松开 Q，恢复折射 |
| :---: | :---: |
| ![相同压力下，底图斜线笔直穿过玻璃](media/fidelity-off.png) | ![蓝线在中央偏移，靠近轮廓时回折](media/fidelity-on.png) |

接着按 **D** 打开[整面检查](liquid-glass-fidelity/references/field.md)。拖动分界线，先选「对照关折射」看折射怎样改变图案，再选「对照静置」看按压产生的变化。**中央和整面的平均位移可能朝不同方向变化**，看读数时要分开。

想试运动中的玻璃，切到[汐港地铁](Liquid-Glass.html#metro)，把站名气泡拖过铁路线。其余四页分别演示[接入按钮](Liquid-Glass.html#host)、[材质对照](Liquid-Glass.html#index)、[分段选择](Liquid-Glass.html#segmented)和[亮度滑块](Liquid-Glass.html#slider)。

## 在 Codex 项目中使用

将整个技能目录放入目标项目，确认文件路径是 `.agents/skills/liquid-glass-fidelity/SKILL.md`。保留同级的 `agents/`、`assets/`、`references/`、`scripts/` 和 `LICENSE`。新开项目会话后可以这样说。

> 使用 $liquid-glass-fidelity 给现有工具栏接入液态玻璃。让底图随按压发生折射，文字保持清晰，保留原有点击和键盘操作。换一张新底图，给出静置、偏心按压、松手三种状态的对照，并说明没测过的设备。

要沿用实验室里调好的玻璃，在「玻璃预设」中选「保存预设」。生成的 `Glass-preset.json` 包含材质、轮廓路径和固定触点，壁纸由目标页面提供。分享前可先了解[预设与核验报告的区别](liquid-glass-fidelity/references/presets.md)。

## 开发与维护

下面的命令都从**仓库根目录**运行，按需选择。

| 任务 | 命令 |
| --- | --- |
| 导出 Web 模块、类型声明和可双击的示例 | `node liquid-glass-fidelity/scripts/export_web.cjs --out glass-web` |
| 导出可拖动的离线对照报告 | `node liquid-glass-fidelity/scripts/capture_field.cjs --out Frame.html` |
| 快速检查渲染器、接入与整面读数 | `node liquid-glass-fidelity/scripts/verify_web.cjs --suite smoke` |
| 检查根目录的六页合集 | `node tools/check-demo.cjs` |
| 只读核对 ZIP、HTML 和校验清单 | `python -B tools/pack-fidelity.py` |
| 修改源码后更新发布文件 | `python -B tools/pack-fidelity.py --build` |

导出 Web 模块只需 Node.js 18.3 或更高版本。生成报告和运行浏览器检查还需要 Playwright 与本机 Chrome。导出时选尚不存在的目标。打包工具只使用 Python 标准库。

**改动从源码开始。** 六页演示的来源在 [`assets/webgl2/`](liquid-glass-fidelity/assets/webgl2/lab.html)，导航在 [`tools/demo-shell.html`](tools/demo-shell.html)。直接编辑生成的 HTML 或 ZIP 会在下次构建时被覆盖。项目图片和图标在 `media/`，不随技能包分发。

[网页接入](liquid-glass-fidelity/references/host.md) · [视频背景](liquid-glass-fidelity/references/video.md) · [材质方程](liquid-glass-fidelity/references/material.md) · [Windows 光路](liquid-glass-fidelity/references/d3d11.md) · [完整验收](liquid-glass-fidelity/references/acceptance.md)

## 旧版与许可

[旧版归档](legacy/README.md)保留早期 `liquid-glass`、npm 0.1.0 / 0.2.0 离线包、折光手册和历史测量。使用当前 Fidelity 无需安装旧包。

本项目独立实现液态玻璃效果。细孔、窄缝和极端长宽比受网格分辨率限制，实际性能需在目标设备上复测。

[MIT 许可](LICENSE) · [当前版本校验值](SHA256SUMS) · [更新记录](RELEASE-NOTES.md)
