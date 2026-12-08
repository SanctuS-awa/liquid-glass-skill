---
name: liquid-glass-fidelity
description: 参照 Apple 公开画面与已认可的 Web 渲染基准，在 Web、Windows、Linux、macOS、iOS 或 Android 实现、移植、调校和验收 Liquid Glass。适用于真实背景折射、多形态控件、滑块和分段选择交互、全局材质设置、背景自适应，以及针对失真、掉帧或软件渲染的排查。
---

# Liquid Glass 跨平台实现与验收

交付一套材质，让圆形播放键、胶囊、滑块和圆角菜单在相同背景、几何和状态下给出相同成像。背景换成沙丘、彩色轨道或黑白分界时，边缘带入的颜色、内部清晰度和投影自然改变。Apple 的公开演示决定要复现哪些可见现象，随包的 Web 着色器给出一份可复查的实现。Apple 没有公布合成层数。[Apple 官方演示](https://developer.apple.com/videos/play/wwdc2025/219/)

## 从这里开始

支持 Agent Skills 的宿主可将整个 `liquid-glass-fidelity` 文件夹放入自己的 skills 目录。使用其他宿主时，让智能体先读本文件，再按下表打开对应参考；示例和工具均使用包内相对路径。

1. **先确定源画面。** 登记谁绘制背景、对应哪一帧、控件坐标如何映射到背景。把滑轨、图片和明确需要折射的内容画入采样源，操作标签、图标和焦点默认保留在前景。背景没有可采样来源时，选系统材质或简化路径，记录可见差异。
2. **把职责写入接口。** 应用级设置持有 `variant / tint / strength / interactive`，叠加系统辅助功能偏好。每个实例只提供轮廓、变换、按压进度、光向变化。亮度、色彩、细节密度、投影和前景对比由同一规则响应。几何输入相同就要能交换两个控件的身份而保持材质画面一致。[材质、形状与逐项验收](references/material.md)
3. **选择平台和交互。** Apple 系统控件优先走系统 Liquid Glass。自绘先让一块玻璃跨越彩带，再共享渲染器画其他轮廓。用原生控件承载值、键盘和无障碍语义，材质读取位置和按压进度。把指针捕获、速度拉伸、反向收束与减少动态效果接入同一呈现时间线。首帧先提供能操作的基础样式，背景或组件变动时安排绘制，稳定后停止。[交互动效规范与回放](references/motion.md)

   | 目标 | 实作入口 |
   | --- | --- |
   | Web，无 SVG 或已有 SVG 场景 | [WebGL 2、WebGPU、Canvas 2D、SVG 与 CSS](references/web.md) · [蓝色滑块](assets/webgl2/slider.html) · [三轮廓与可移动底图](assets/webgl2/index.html) · [分段选择透镜](assets/webgl2/segmented.html) |
   | Windows、Linux | [D3D11 与 DirectComposition、Qt Quick 与 Wayland](references/windows-linux.md) |
   | macOS、iOS、Android | [SwiftUI、AppKit、UIKit 与 Android RuntimeShader](references/apple-android.md) |

4. **冻结场景，检查实图。** 先对 Apple 原片锁定姿态、时间与坐标，检查内部、边缘、投影和前景，再移动背景或按压。固定同一组输入，只替换轮廓、背景或全局材质，检查所有实例以及修改设置以后新建的实例。针对新背景或新形状复测，上一个失败样本保留作回归。[同帧比图、动画和通过条件](references/acceptance.md) · [官方比对的 12 个姿态](references/apple-frames.json) · [可离线重跑的九组分区比较](assets/calibration/manifest.sample.json)
5. **在目标设备读呈现和 GPU。** 记录设备、后端、DPR、刷新率及画质档。静止、连续拖动、滚动背景、展开菜单和多实例分别测。一个帧耗时超标时，先找它花在捕获、传输、着色、同步还是桌面合成，再改变对应开销。每次优化重跑画质检查。[压测与定位](references/acceptance.md)

搭建完整 Web 界面时，可查 Bilal Gürşen 的 Liquid Glass UI 如何让语义控件、局部背景和共享绘制协作，以及局部 DOM 重绘的边界。[Web 实作案例与来源](references/web.md#liquid-glass-ui-的-web-实作案例)

## 交付给使用者

附上可运行入口、一组同姿态的官方画面与实际画面、最差形态或时刻，以及该设备的呈现帧间隔和 GPU 测量范围。写清已运行的后端、降级时会丢失的效果和仍未实测的平台。只拿到单张参考图时，可以验静态外观；动效和性能保留独立的验证状态。
