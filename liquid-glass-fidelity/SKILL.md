---
name: liquid-glass-fidelity
description: 在 Web、Windows、Linux、macOS、iOS 和 Android 中实现、移植、调试或验收液态玻璃（Liquid Glass）。适合真实底图折射、整面按压、触点高光、带孔轮廓、玻璃滑块和按钮，也用于排查中心不弯、取样错位、动画闪烁和拖动卡顿。
---

# Liquid Glass 实现与验收

先在目标项目找到背景来源、显示它的坐标变换、要折射的内容和需要保持清晰的前景。保留原有布局、控件行为与用户指定的材质。只读当前任务需要的入口。

| 任务 | 从这里开始 |
| --- | --- |
| 为照片、视频或画布加玻璃按钮 | [最小示例](assets/webgl2/host.html) · [裁切、更新和降级](references/host.md) · [播放与跳转](references/video.md) |
| 把引擎带到新项目或避免全局命名冲突 | [导出 ES 模块、传统脚本与离线示例](references/export.md) |
| 已有渲染循环，多控件或多层滚动 | [渲染器 API 与网格](references/renderer.md) · [Web 后端](references/web.md) |
| 保存或复用材质、SVG 和固定触点 | [自由实验页](assets/webgl2/lab.html) · [预设导入](references/presets.md) |
| 留存或分享一次整面检查 | [离线报告](references/field.md#导出可拖动的离线报告) · [采集脚本](scripts/capture_field.cjs) |
| 连续移动的背景、局部纹理上传 | [汐港地铁](assets/webgl2/metro.html) · [坐标与性能](references/metro.md) |
| 交互、取消、键盘、减弱动态效果 | [滑块](assets/webgl2/slider.html) · [分段选择](assets/webgl2/segmented.html) · [手势回放](references/motion.md) |
| 原生平台或跨端移植 | [Windows 与 Linux](references/windows-linux.md) · [Direct3D 11 光路](references/d3d11.md) · [Apple 平台与 Android](references/apple-android.md) |
| 复现指定画面或核对参考视频 | [三轮廓页](assets/webgl2/index.html) · [配准与分区测量](references/acceptance.md) · [逐帧对照](references/review.md) |

## 接入时保留的约束

1. **同一时刻，正确位置。** 将要折射的壁纸、轨道或场景合成到同帧源纹理。计入裁切、缩放、滚动、DPR 和坐标系。玻璃不得采入自身。标签、图标和焦点圈通常最后绘制。拿不到像素时使用系统材质或清楚标明简化效果。
2. **同一材质，几何决定光路。** 遵守[材质方程与单位](references/material.md)。整块轮廓共同求解高度和法线，压力与偏心触点作用于整面。顶点计算直达、内部回返与反射的取样中心。片元仅围绕这些坐标过滤和合光。测光排除孔洞和外部，只影响成像。距离场只保存几何。禁止按场景、像素、区域、颜色或参考帧指定折射、边带倍率和补光。
3. **控件可以独立运行。** 原生控件管理值、键盘、焦点和辅助功能。覆盖拖动、释放、取消、失焦和系统偏好。静止后停止绘制。图形上下文丢失时保留可操作的基础外观，恢复后重传当前底图并重画。

## 根据症状验证

| 现象 | 先做的对照 | 进一步查验 |
| --- | --- | --- |
| 只有边缘在动，或中央看不出折射 | 换斜纹网格，按 P 固定，再点偏心位置。按 D 分别对照关折射和静置。区分位移、成像与中央无样本。 | [整面检查](references/field.md) · [按压回归](references/acceptance.md#按压回归) |
| 换图后光路改变，或图案在错误的位置 | 固定姿态只换壁纸。法线和位移应一致，内部成像应跟随新纹理。再用斜线测实际取样位置。 | [换图核验](references/acceptance.md#壁纸与轮廓盲测) · [纹理配准](references/sampling.md) |
| 小孔消失、细缝粘连、长条中心异常 | 分别看轮廓覆盖、势函数和残差。用圆盘、圆环与狭长解析解交叉检查。 | [轮廓求解](references/contour.md) |
| 改材质后出现跳变或错误方向 | 散射变化不应移动光路。`ior=1` 或 `strength=0` 时直达位移归零。检查全反射边界和能量分配。 | [独立顶点测量](references/rays.md) · [运动帧序列](references/temporal.md) |
| 拖动卡顿、松手后仍耗电 | 分开记录同步求解、纹理上传、CPU 提交、GPU 和实屏呈现。比较首次与重复拖动、静置与唤醒。 | [实际拖动成本](references/motion-cost.md) · [上传计时](references/metro.md) |

## 完成前

优先复测目标项目的真实入口。换一张未经调参的底图、改变画幅或 DPR、尝试新轮廓并检查降级。改随包 Web 实现时，在技能根目录运行 `node scripts/verify_web.cjs --suite smoke`，按需选 [optics、lab、ui 或 all](references/acceptance.md#控件与实验页回归)。附带示例通过后仍需在目标项目验证。

做独立对照时先锁定实现、默认参数和判据，再看留出样本。截图、分区、色差和过渡宽度仅用于验证。保留失败案例，修复机制后另换样本复测。分开记录[公开演示的历史姿态](references/apple-frames.json)、[自制样本](assets/calibration/manifest.sample.json)和本次实测。

交付可运行入口、修改位置、实测条件、失败案例及未测范围。区分跨宿主一致、换图光路独立和视觉相似。随包 WebGL 2 材质是对 [Apple 公开演示](https://developer.apple.com/videos/play/wwdc2025/219/) 的独立近似，内部参数未知。
