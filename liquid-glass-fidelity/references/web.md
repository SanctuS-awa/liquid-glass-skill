# Web 实现与验证

给已有网页加玻璃时，先看[带降级的最小页面](../assets/webgl2/host.html)和[适配器用法](host.md)。需要复用渲染循环、独立裁切或减少小控件的网格开销时，用[多批次绘制](renderer.md)。

要跨项目复用现有引擎，先看[导出模块、类型声明和可双击的示例](export.md)。使用视频底图时，按[视频接入](video.md)处理暂停、跳转、换源和释放。

## 自由测试

直接打开[壁纸实验页](../assets/webgl2/lab.html)。从六种程序绘制的底图中选一张，或导入浏览器可解码的本地壁纸。也可拖入或粘贴图片。切换预设、手绘或粘贴 SVG 路径，改变大小、比例、旋转和触点。按住 B 查看原图，按 P 保持按压，按 F 切换全屏。

按 P 保持按压，再点玻璃固定偏心触点。按 D 打开[整面检查](field.md)，在同一壁纸上比较关闭折射、静置与按下的效果。按住 B 或切到原壁纸时，聚焦画布后用方向键平移壁纸，按住 Shift 加速。

切到「法线」或「折射位移」，保持几何和材质不动，只换壁纸。比较完全在玻璃内的区域，边缘抗锯齿覆盖处会混入底图。回到「玻璃」检查同一路径实际折入的内容。详见[盲测](acceptance.md#壁纸与轮廓盲测)。

三种控件演示与实验页共用 [optics.js](../assets/webgl2/optics.js) 和 [renderer.js](../assets/webgl2/renderer.js)。[三轮廓对照](../assets/webgl2/index.html)可调背景、按压和展开。[分段选择](../assets/webgl2/segmented.html)使用原生单选控件，透镜采样真实标签。[蓝色滑块](../assets/webgl2/slider.html)由原生范围控件承载数值，静置拇指单独合成在轨道上方。

## 触点和按压

三轮廓示例既能调节所有轮廓的按压基线，也能按住其中一个轮廓。蓝色滑块和分段选择使用相同的 [contact.js](../assets/webgl2/contact.js)。在按下时构造 `new GlassContact(event)`，在活动指针移动时调用 `move(event)`。每帧将 `sample(now, stage, width, height, reduced)` 的返回值传给对应形状的 `contact`。传入的舞台应与绘制画幅重合，包括裁切区外的部分。存在旋转、透视或非零视口原点时，由应用按实际逆变换提供布局坐标。

可选的 `contact` 包含布局坐标 `x, y` 和扩散进度 `progress`。进度在按下后约 360 ms 内从 0 到 1。拖动只更新位置，保留最初的时间。抬手或取消后随 `press` 收束，到零清除触点。键盘和无触点的参考定格省略该字段。减少动态效果直接取终态，关闭交互后不绘制触点光。示例中的 360 ms 是演示选值。

## 接入自绘场景

需要背景画布和与之对齐的透明叠加画布。按顺序加载 `contour.js`、`optics.js`、`renderer.js`。所有轮廓都依赖 `contour.js` 的整面求解器。每种轮廓以可见短边为单位缓存高度势与梯度，自定义路径另存有符号距离。改动压力、触点或整面拱高 `sag` 时复用几何缓存。旧的 `bevel` 参数已移除。手势与弹簧可使用 `contact.js` 和 `glass-motion.js`。背景可来自自有 Canvas、ImageBitmap、已解码的图片或视频帧。视频需要同源或允许跨域纹理上传。

```js
const glass = createGlassRenderer(overlay);
const prefs = {variant: "regular", strength: 1, interactive: true};
const shapes = [
  {x: 24, y: 40, width: 64, height: 64, radius: 32},
  {x: 128, y: 40, width: 174, height: 96, rotation: 15,
   path: "M0 0H1000V1000H0Z M350 350H650V650H350Z"}
];
glass.setBackdrop(backdrop);
// UI 切换视图时传入 "normals" 或 "rays"，复用同一组顶点与光路。
function show(view = "glass") {
  glass.draw(shapes, {...prefs, view});
}
show();
```

- 单个自定义轮廓接受 `1000 × 1000` 设计坐标中的 SVG 路径数据 `d`。只传路径字符串，省略 SVG 文档、样式和脚本。奇偶规则支持孔洞。[contour.js](../assets/webgl2/contour.js) 只读取轮廓和宽高比。R32F 纹理保存到边界的有符号距离，长度以短边归一化，四周留半个短边。构建成本集中在路径或比例改变时。拖动、旋转和等比缩放复用结果。密集手绘可在预览中展示线条，提交轮廓再建场。
- 未知展开初态时省略 `restArea`。需要表达真实展开时传入初始边界框面积。它决定散射，具体见[材质输入](material.md#输入与更新)。默认布局单位等于源坐标。对于 `<img>` 使用 `naturalWidth` 和 `naturalHeight`，Canvas 和 ImageBitmap 使用实际像素。需要不同尺寸时传 `draw(shapes, prefs, world, sceneFromStage)`。`world` 为左、上、宽、高组成的数组。`sceneFromStage` 是从舞台到源纹理坐标的 3×3 列主序仿射矩阵。将旋转、滚动、裁切和 `object-fit: cover` 纳入变换。宿主按可见尺寸与 DPR 分配绘图缓冲，散射足迹用完整的二维变换投影到实际纹理。`srcset` 的倍率已经在上传与采样时处理，传入矩阵不要再乘一次。见[响应式图片和非等比布局](host.md)。
- 源内容更新时再调用 `setBackdrop` 上传 sRGB 纹理和生成 mip。视频按新帧更新。玻璃、操作前景和指针都留在采样源之外。上下文恢复后重建资源并重传当前帧，销毁时调用 `dispose()`。
- [材质参数表](material.md#输入与更新)列出范围与单位。固定轮廓、按压和触点，单独切换 `strength`、`ior`、`roughness`。前两项影响偏移，最后一项仅影响散射。观察真实底图上可追踪的纹路是否随偏移改变。

## 历史对照

原 v8 网页用 SVG 组织舞台、轨道、版式和前景，优先由 WebGL 2 绘制，其次尝试 Canvas 2D 与 SVG 滤镜。历史 `gpu-glass.js` 的 SHA-256 为 `cfa4a10596a8882fe3bf3e5f7c76a281dd9e5de599be9cb98c6b3204cbcf6378`。以下数据只描述旧实现。新模型在独立样本上另测，历史误差不得用于拟合材质参数。

要复现原版的官方图对比，使用[12 个姿态的时间、轮廓与裁切](apple-frames.json)。`shape` 位于 `logicalSource` 所示的逻辑画幅，`stageFromLogical` 按 Canvas 2D 的六参数顺序映射到 960×540 舞台，`cropOnStage` 是该舞台上的裁切。登记值只供验收定位，渲染器不读取此文件。原版 v8 在这 12 个姿态上按姿态等权计算，内部/近沿 RGB MAE 分别为 **10.20 / 13.33**（8 位 RGB）；开关近沿仍有约 23 的 MAE。96 帧黑白分界连续片的同两区 p95 为 **5.59 / 12.53**。这些数包含原片压缩、底图重建和前景误差；目标设备应另取留出帧。随包无 SVG 示例采用自制背景，可用来复现实现行为。[Apple 参考视频](https://developer.apple.com/videos/play/wwdc2025/219/)

## 与 HTML 合成

- 对普通 HTML 列表，WebGL 没有可任意读取已合成 DOM 背景的标准接口。若所需内容可由应用绘制，可让列表与采样纹理共用同一个画面模型；若做不到，保留真实 DOM 和语义，使用浏览器原生背景模糊或简化材质并声明折射差异。不要逐帧把整页 DOM 序列化成图片。Electron 窗口透明只改变桌面合成方式；窗外程序的像素来源另依系统能力。[Windows 与 Linux 桌面合成](windows-linux.md)
- 先由浏览器合成底图、透明玻璃目标，再叠 HTML 或矢量前景。装饰 Canvas 用 `pointer-events:none` 和 `aria-hidden`，保留原控件焦点和命中区域。共享背景的多个对象可以一批绘制。产品如需跨形状融合，应先合并其几何。

## Liquid Glass UI 的 Web 实作案例

Liquid Glass UI 是 Bilal Gürşen 的 React 组件示例。2026-12-07 在 Chrome 打开该站 Slider，分别实测鼠标和键盘。鼠标在 40% 按住，白色滑块展开成透明透镜，在 78% 松手后滑块停在该位置并恢复白色；键盘聚焦后按右箭头可从 40 调到 41。实现用原生 range 承载数值，用不拦截指针的装饰 Canvas 画玻璃。应用集成以 shadcn registry 分发组件源文件，Slider 的 registry 包含渲染文件和锁定版本的 UI SDK 依赖。[项目文档](https://liquidglass.onemorethink.dev/docs) · [安装文档](https://liquidglass.onemorethink.dev/docs/installation) · [Slider 预览](https://liquidglass.onemorethink.dev/docs/slider) · [Slider registry](https://liquidglass.onemorethink.dev/r/slider.json)

- **在真实页面安排玻璃。** 编辑器的网格、侧栏和滚动面板沿用应用布局。先在工具栏、分段选择、输入或浮层用材质，检查背景中有没有可辨识的边线穿过玻璃。纯色底上层级不清时，可加底色。按应用密度统一同行控件高度，需要保持独立的按钮须在按压或变形时仍有足够间距，属于一体的按钮组可共用一块外轮廓。图标独立操作时给出无障碍名称。[Building a screen](https://liquidglass.onemorethink.dev/docs/layout)
- **共享图形资源。** 该项目的常规组件共用一个 WebGL 2 上下文，Slider、Switch 和 Checkbox 另外共用一个上下文。结果可分发到各自的 2D Canvas。接入自绘场景时也可直接在同一个叠加目标批绘，省去逐控件复制。以可见性和脏状态安排更新，光向变化可复用已上传的背景，静止和离屏时跳过光学绘制。有连续运动的底图时，以真实新帧唤醒对应区域。[主引擎](https://github.com/bilalgursen/liquid-glass/blob/main/src/components/liquid-glass/engine.ts) · [控件渲染器](https://github.com/bilalgursen/liquid-glass/blob/main/src/components/liquid-glass/controls/glass/runtime.ts)
- **按背景来源选路径。** 该项目为滑块和开关直接绘制轨道与填充；按钮与卡片等可用局部 DOM 重绘，重建一部分 CSS 背景、文字和媒体供采样。后者会略过阴影、伪元素、旋转、遮罩、锥形渐变和部分滤镜，跨域资源还受 CORS 约束。产品如要求这些细节准确成像，把它们放入应用掌控的同帧源图。只取得普通 DOM 时，按可验证的重绘范围声明可采样内容，或保留基础材质。[Building a screen](https://liquidglass.onemorethink.dev/docs/layout#give-clear-glass-something-to-bend) · [DOM 重绘源码](https://github.com/bilalgursen/liquid-glass/blob/main/src/components/liquid-glass/dom-snapshot.ts)
- **先让控件可用，再增强绘制。** 可延后加载渲染器，装饰层真正输出首帧后再撤掉 CSS 外观。初始化失败或上下文丢失时恢复 CSS，保留标签、输入值、焦点、错误及禁用状态。减少动态效果时取消弹簧、速度拉伸和刻意的前景淡出，跟随拖动并直接显示当前状态。第三方案例中的普通玻璃按钮提供了 CSS 外观，滑块等控件独立加载渲染器。发布前逐组件验证实际降级路径。[按钮源码](https://github.com/bilalgursen/liquid-glass/blob/main/src/components/liquid-glass/glass-button.tsx) · [控件加载源码](https://github.com/bilalgursen/liquid-glass/blob/main/src/components/liquid-glass/controls/glass/useGlassCanvas.ts)

## 换后端时保留什么

| 后端 | 实现步骤 | 验证重点 |
| --- | --- | --- |
| WebGPU / WGSL | 建带 mip 的场景纹理，独立绑定可选轮廓距离场。图片可用 `copyExternalImageToTexture`，各级 mip 另行生成。顶点在共享网格上求法线和透射落点，片元对背景作对称散射采样并合光。 | 确认原点、剪裁、混合及颜色编码。更换壁纸复验法线与位移。设备丢失时重建资源。 |
| Canvas 2D | 用 Canvas 保存来源，按几何生成覆盖整个轮廓的三角片。每片计算从源三角形到目标三角形的仿射矩阵，裁切路径后 `drawImage`。清晰背景和低分辨率背景分别缓存，轮廓内叠散射与反光，外部绘制投影。缓存 Path2D、网格和变换，几何或压力变更才改网格。 | 看三角接缝、高 DPR 成本、边缘回光与宽折射的损失。若减采样，优先处理柔化场，保留清晰源与前景。 |
| SVG 滤镜 | 已有 SVG 可作为独立的背景和前景。简化路径用 `feGaussianBlur` 与 `feComposite` 提供柔化和遮罩。需要完整折射时由 WebGL 读取应用绘制的背景，避免手绘位移贴图。 | 分浏览器检查滤镜覆盖区、单位缩放和阴影裁切，说明与完整光路的差异。 |
| CSS 背景材质 | 在只能使用 DOM 背景时，通过支持的 `backdrop-filter` 模糊、透明底色、轮廓与投影保留层次；减少透明度时改高遮盖底色。 | 彩轨仍直穿轮廓说明当前只做了柔化。将该后端列为简化画质。 |

[W3C WebGPU 纹理与渲染管线](https://www.w3.org/TR/webgpu/) · [WGSL 纹理取样](https://www.w3.org/TR/WGSL/#texture-builtin-functions) · [SVG Filter Effects 位移规则](https://www.w3.org/TR/filter-effects-1/#feDisplacementMapElement)

## 怎么压性能

| 在轨迹里发现什么 | 优先改哪里 | 改完看什么 |
| --- | --- | --- |
| 页面静止仍持续绘制 | 取消永久 rAF；背景、几何、设置或交互变化时才排一帧。同一帧合并多次通知。 | 静止后绘制和上传计数停止，首次交互能立即恢复。 |
| 拖动导致频繁上传或重建缓冲 | 纯位移使用矩阵。共享纹理、网格和程序；渲染目标按尺寸分档复用。只为源内容变更更新背景金字塔。 | 拖动自己的玻璃时背景上传计数不变，几何连续且没有旧纹理。 |
| 高 DPR 或大面板填充成本高 | 仅绘制玻璃与其投影的外接区域；按实测限制工作缓冲分辨率，先测网格密度、纹理采样和填充各自耗时。移动对象时清理旧、新区域与拖尾。 | 以原显示 DPR 重测细白边、圆角、投影和前景；减采样后检查滚动拖色及窄孔丢失。 |
| 有阻塞或多实例开销 | 把采样计时改异步，移出热路径的同步查询与像素回读。需要前景亮度时可由应用源生成小色样并复用。多实例共用一个 GPU 上下文，密集区域按需批绘。 | GPU 性能之外看主线程、上传和合成轨迹。若主要成本在真正的源更新，单独再测动态底图。 |

**实际量 GPU。** 打开三轮廓对照示例，在 DevTools 的 Snippets 运行 `measure_webgl.js`，再执行以下两条。每条会创建专用离屏目标，驱动三个形状按压，返回真实适配器信息、缓冲尺寸和异步 GPU 查询的分位数。第二条会重发同一底图，衡量新增提交在 GPU 时间线内的工作。来源捕获、CPU 复制、桌面合成、用户感受到的帧间隔须从正常产品路径另测。驱动禁用计时扩展时记录不可用，改用平台 GPU 分析工具。[GPU 计时脚本](../scripts/measure_webgl.js)

```js
await measureGlassDemo()
await measureGlassDemo({upload: true})
```

历史基准在 Windows Intel Graphics / ANGLE D3D11、DPR 1、1000×422 缓冲中运行，每项 120 个有效样本。Chrome 158 的 GPU p95 为 1.38 ms（缓存背景）和 3.31 ms（重传并重建环境场）；Edge 158 分别为 1.55 和 1.37 ms。两条路径均有测量波动，比较优化时要重复采集。历史测试还在 Chrome 最终合成截图中核对了三个形状、三种背景及材质、压力、着色、强度和背景位置的变化。完整应用按[呈现与画质验收](acceptance.md)检查。[Khronos GPU 计时规范](https://registry.khronos.org/webgl/extensions/EXT_disjoint_timer_query_webgl2/) · [Chrome Performance 工具](https://developer.chrome.com/docs/devtools/performance/reference/)
