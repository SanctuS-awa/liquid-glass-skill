<img align="right" src="liquid-glass-fidelity/branding/icon.png" width="88" alt="Liquid Glass Fidelity 终端图标">

# Liquid Glass Fidelity

一份教 AI 实现和验证液态玻璃的 Skill，附带可离线运行的 WebGL 2 实验页。换上自己的壁纸，画一个带孔的轮廓，再按住玻璃，就能观察背景图案怎样穿过整块曲面。

**[下载 Skill 与离线示例](https://github.com/SanctuS-awa/liquid-glass-skill/raw/refs/heads/main/liquid-glass-fidelity.zip)** · [阅读 SKILL.md](liquid-glass-fidelity/SKILL.md) · [光学源码](liquid-glass-fidelity/assets/webgl2/optics.js) · [验收方法](liquid-glass-fidelity/references/acceptance.md)

![自由测试页。左侧是蓝紫和珊瑚色壁纸上的玻璃面板，右侧可选择轮廓、调整材质并核验换图结果。](media/fidelity-lab.png)

## 先看玻璃中央的蓝线

下面两张图来自同一次长按。壁纸、轮廓、压力、光照和材质都保持不变，只切换折射强度。沿蓝线从上向下看，注意它在玻璃中央的走向，再看两侧的绿线如何回折。

| 按住 Q · 关闭折射 | 松开 Q · 恢复折射 |
| :---: | :---: |
| ![玻璃仍有反光和阴影，斜线保持笔直](media/fidelity-off.png) | ![同一按压状态下，蓝线弯曲，两侧绿线回折](media/fidelity-on.png) |

### 在本机复现

1. 解压下载包，用支持 WebGL 2 的 Chrome 打开 `liquid-glass-fidelity/assets/webgl2/lab.html`。无需启动服务器。导入、拖放或粘贴的壁纸由浏览器在本地处理。
2. 选择「斜纹网格」和「清透」，按 **P** 保持按压。按住 **Q** 只关闭折射，按住 **B** 查看原始壁纸。触屏可用画布下方的对应按钮。
3. 换一张自己的图，选择预设轮廓、手绘闭合曲线，或粘贴 SVG 路径的 `d` 属性。支持凹口、镂空和多个子路径。按 **R** 还原玻璃，按 **F** 切换全屏。

如果一条黑白分界线刚好穿过对称玻璃的中心，它可能仍然很直。把玻璃移开一点，或换成斜纹网格，观察相邻线条的间距会更容易看出形变。

## 安装到 Codex

在终端运行下面的命令，将 Fidelity 安装到当前用户的 Codex 环境。

```sh
npx skills add SanctuS-awa/liquid-glass-skill --skill liquid-glass-fidelity --agent codex --global
```

也可以把解压后的整个 `liquid-glass-fidelity/` 文件夹放进项目的 `.agents/skills/`，确认里面有 `SKILL.md`。新开会话后，可以直接发送这段提示词。

```text
使用 $liquid-glass-fidelity 为这个项目实现可拖动、可长按的液态玻璃。
用当前背景做折射，保持前景文字清晰。所有轮廓共用同一套材质。
用一张新壁纸和一个带孔轮廓复测，给出静置、长按、松手的同帧对照，
说明中央图案怎么变、有哪些差异、哪些设备还没有测。
```

仓库还保留了早期的 [`liquid-glass`](liquid-glass/SKILL.md) 和配套的 `liquidglass-skill-0.2.0.tgz`。上面的命令和 ZIP 对应 `liquid-glass-fidelity`。仓库版本保持 **0.2.0**。

## 验证换图后光路是否一致

在「换图核验」里点「记录基准」。保持浏览器窗口、玻璃位置、轮廓、材质和按压状态不变，只换一张壁纸，再点「核对当前」。

| 检查对象 | 预期结果 |
| --- | --- |
| 壁纸 | 换成不同图案后，摘要改变 |
| 法线、折射位移 | 两张诊断图的摘要分别与基准一致 |
| 最终成像 | 透过玻璃能看到新内容，常规材质的曝光和反光可随背景变化 |

[核验代码](liquid-glass-fidelity/assets/webgl2/verify.js) 比较三张 PNG 的完整 SHA-256，界面显示前八位。再把折射率从 1.5 改为 1 做反向检查，曲面法线保持不变，原有的非零折射位移应消失。这个实验只验证固定输入下的光路独立性。要判断与参考画面的相似度，还需要同帧对照。

## 实现与示例

[轮廓求解器](liquid-glass-fidelity/assets/webgl2/contour.js) 在完整填充区域求解曲面，孔洞和外轮廓共同限定边界。按压改变整面载荷，偏心触点让整个曲面倾斜。[顶点程序](liquid-glass-fidelity/assets/webgl2/optics.js) 根据曲面法线和折射率计算光路，不读取壁纸颜色。片元程序围绕这些落点对称取样，合成透射、散射和反光。具体推导和参数见[材质说明](liquid-glass-fidelity/references/material.md)。

| 想验证的行为 | 解压后打开 `assets/webgl2/` 中的文件 |
| --- | --- |
| 壁纸、手绘、SVG、法线和位移 | [`lab.html`](liquid-glass-fidelity/assets/webgl2/lab.html) |
| 同一背景下的圆形、胶囊和面板 | [`index.html`](liquid-glass-fidelity/assets/webgl2/index.html) |
| 按住滑块、跨越轨道、松手复位 | [`slider.html`](liquid-glass-fidelity/assets/webgl2/slider.html) |
| 拖动分段选择器、观察文字交接 | [`segmented.html`](liquid-glass-fidelity/assets/webgl2/segmented.html) |

[Web 接入](liquid-glass-fidelity/references/web.md) · [Windows 与 Linux](liquid-glass-fidelity/references/windows-linux.md) · [Apple 平台与 Android](liquid-glass-fidelity/references/apple-android.md) · [交互与回放](liquid-glass-fidelity/references/motion.md)

## 运行按压回归

在 `liquid-glass-fidelity/` 目录运行。需要 Python 和本机 Chromium 系浏览器。脚本会新建 `press-run/`，保存截图和 `results.json`。再次运行时换一个尚不存在的输出目录。

```sh
python -m pip install pillow "websockets>=15"
python -B scripts/check_press.py --out press-run
```

[按压脚本](liquid-glass-fidelity/scripts/check_press.py) 检查明暗过渡、内角连续性、触点光、控件独立性、持续按压、松手恢复和折射响应。更多底图配准、同帧测量与性能测试见[验收文档](liquid-glass-fidelity/references/acceptance.md)。

此 WebGL 2 示例独立实现了对 [Apple 公开演示](https://developer.apple.com/videos/play/wwdc2025/219/) 中可见效果的近似。细小孔洞、窄尖角和极端长宽比会受网格分辨率限制。不同设备上的画质、手势和帧率需要分别验证。

[MIT 许可证](LICENSE) · [文件校验值](SHA256SUMS) · [终端图标动效](liquid-glass-fidelity/branding/motion.gif)
