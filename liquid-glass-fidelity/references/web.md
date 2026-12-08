# Web 有 SVG 和没有 SVG 时怎么画

被认可的 v8 网页通过 SVG 组织舞台、轨道、版式和前景。它优先由 WebGL 2 绘制玻璃面，失败后尝试 Canvas 2D，再尝试 SVG 滤镜。原 v8 `gpu-glass.js` 的 SHA-256 为 `cfa4a10596a8882fe3bf3e5f7c76a281dd9e5de599be9cb98c6b3204cbcf6378`。当前版本在此基础上以轮廓厚度限制回返取样距离，并按实际纹理密度选择采样级别。随包示例与当前网页共享光学代码，以 Canvas 提供背景、HTML 处理输入。[光学模型](../assets/webgl2/optics.js) · [宿主与纹理绑定](../assets/webgl2/renderer.js)

三个无 SVG 示例均可离线直接打开。三轮廓对照可调背景位置、按压和展开程度。分段选择以原生单选控件承载色组状态，透镜采样实际标签。蓝色滑块以原生范围控件承载数值，按住时展开、横拖时从正在变化的滑轨取样、松手后回到白色滑块。两种控件都支持键盘和减少动态效果。[三轮廓与可移动底图](../assets/webgl2/index.html) · [分段选择透镜](../assets/webgl2/segmented.html) · [蓝色滑块](../assets/webgl2/slider.html)

## 首选路径：已有 Canvas、图片、视频或应用自绘场景

要复现原版的官方图对比，使用[12 个姿态的时间、轮廓与裁切](apple-frames.json)。`shape` 位于 `logicalSource` 所示的逻辑画幅，`stageFromLogical` 按 Canvas 2D 的六参数顺序映射到 960×540 舞台，`cropOnStage` 是该舞台上的裁切。登记值只供验收定位，渲染器不读取此文件。原版 v8 在这 12 个姿态上按姿态等权计算，内部/近沿 RGB MAE 分别为 **10.20 / 13.33**（8 位 RGB）；开关近沿仍有约 23 的 MAE。96 帧黑白分界连续片的同两区 p95 为 **5.59 / 12.53**。这些数包含原片压缩、底图重建和前景误差；目标设备应另取留出帧。随包无 SVG 示例采用自制背景，可用来复现实现行为。[Apple 参考视频](https://developer.apple.com/videos/play/wwdc2025/219/)

加载 `optics.js`、`renderer.js`，建立绘制背景和叠加玻璃的两个画面。背景可来自应用拥有的 Canvas、ImageBitmap、已加载图片或已解码视频帧。图片与视频按固有像素尺寸分配纹理。视频需要同源或允许跨域纹理上传，按新视频帧事件更新。底图若含滑轨、列表或地图标记，这些元素也必须按真实层序绘入源画面。合成后的玻璃、前景文字和指针留在采样源之外。

```js
// backdrop 是可见、已合成的背景 canvas。overlay 是与它对齐的透明 canvas。
// 这个例子用 backdrop 的像素坐标作为布局单位。
const glass = createGlassRenderer(overlay);
const settings = {variant: "regular", strength: 1, tint: null, interactive: true};
const shapes = [
  {x: 24, y: 40, width: 64, height: 64, radius: 32},
  {x: 128, y: 40, width: 174, height: 64, radius: 32}
];
glass.setBackdrop(backdrop);
glass.draw(shapes, settings);

// 按压或全局设置变化，只提交玻璃。底图内容变更时先 setBackdrop。
shapes[0].press = 0.7;
settings.tint = "#90b2ff";
glass.draw(shapes, settings);
```

- 布局层负责将叠加 Canvas 的绘图缓冲调整到可见 CSS 尺寸 × 选定 DPR。该缓冲、背景纹素、布局坐标可以有不同尺寸；使用 `draw(shapes, settings, world, sceneFromStage)` 显式传视口和从布局到源图的 3×3 列主序变换。将旋转、滚动、裁切和 `object-fit: cover` 都纳入变换。示例默认逻辑单位等于背景纹素，更大采样倍率的产品按对应比例换算 mip 足迹。[宿主示例](../assets/webgl2/scene.js)
- 同一个背景版本只上传一次，完成小范围/宽范围细节预处理及 mip 构建。按压、纯位移及修改全局设置只更新几何和 uniform。动态背景每个新帧只合成一次；可直接复用已有 GPU 渲染目标时，省去 Canvas 到纹理的复制。恢复图形上下文时重建全部 GPU 资源并重传当前源。
- 2× 底图上，每个布局半径占两倍纹素，对应显式 mip 级增加 1。随包宿主和着色器依据映射矩阵的列长度换算局部、宽域和顶点照明的取样足迹。严重的非等比映射可先按显示比例重绘源图，或按两个方向分别计算采样核。

蓝色滑块的背景只画底色、灰轨与当前值的蓝轨，静息白滑块独立合成在上面。按住不动时更换轨道颜色或加入斜标记，可直接检验同一透镜是否折入新内容。沿边返色的行程受轮廓短边限制，避免小胶囊把中线的颜色带到整条长边。当前统一上限采用参考组件公开的最大位移与按住高度之比（37/120）；它是 Web 实现的设计比例。这个计算只读几何与压力。[滑块源码](https://github.com/bilalgursen/liquid-glass/blob/main/src/components/liquid-glass/controls/RangeSlider.tsx) · [可操作的滑块](../assets/webgl2/slider.html)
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
| WebGPU / WGSL | 设备可用时建一张可采样场景纹理和一张带 mip 的环境纹理。图片可用 `copyExternalImageToTexture`；同帧应用渲染目标直接绑定为输入。为各 mip 的独立视图依次缩小，不能假设 API 会自动生成 mip。将轮廓环存为 vertex/index buffer，实例参数放 uniform 或 storage buffer。顶点阶段 `textureSampleLevel`，片元阶段保留显式 LOD 与 `textureSampleGrad`。最后按目标 alpha 约定混合并呈现。 | 单独确认纹理原点、剪裁坐标、混合及颜色编码。将 WGSL 与 WebGL 产物放在相同背景和几何上逐区比图。设备丢失重建资源，adapter 不可用时运行后备路径。 |
| Canvas 2D | 用 Canvas 保存来源，按几何生成沿边的三角片。每片计算从源三角形到目标三角形的仿射矩阵，裁切路径后 `drawImage`。清晰背景和低分辨率背景分别缓存，轮廓内叠散射与反光，外部绘制投影。缓存 Path2D、网格和变换，几何或压力变更才改网格。 | 看三角接缝、高 DPR 成本、边缘回光与宽折射的损失。若减采样，优先处理柔化场，保留清晰源与前景。 |
| SVG 滤镜 | 以共享、对齐的真实底图作为滤镜图像源，轮廓生成法线或位移图；将向量的两个分量编码到通道，平坦处设为中性。`feDisplacementMap` 反查底图，`feGaussianBlur` 准备柔化，`feComposite` 分配内外覆盖，之后做轮廓照明与投影。明确 `filterUnits`、`primitiveUnits`、`color-interpolation-filters`，由最终可见区域反推各输入范围。 | 各目标浏览器分别实拍滤镜；滤镜能改变其输入图，不等于能取得任意 HTML 背景。检查单位缩放、外影裁切和大滤镜区域的开销。 |
| CSS 背景材质 | 在只能使用 DOM 背景时，通过支持的 `backdrop-filter` 模糊、透明底色、轮廓与投影保留层次；减少透明度时改高遮盖底色。 | 彩轨仍直穿轮廓说明当前只做了柔化。将该后端列为简化画质。 |

[W3C WebGPU 纹理与渲染管线](https://www.w3.org/TR/webgpu/) · [WGSL 纹理取样](https://www.w3.org/TR/WGSL/#texture-builtin-functions) · [SVG Filter Effects 位移规则](https://www.w3.org/TR/filter-effects-1/#feDisplacementMapElement)

## 怎么压性能

| 在轨迹里发现什么 | 优先改哪里 | 改完看什么 |
| --- | --- | --- |
| 页面静止仍持续绘制 | 取消永久 rAF；背景、几何、设置或交互变化时才排一帧。同一帧合并多次通知。 | 静止后绘制和上传计数停止，首次交互能立即恢复。 |
| 拖动导致频繁上传或重建缓冲 | 纯位移使用矩阵。共享纹理、网格和程序；渲染目标按尺寸分档复用。只为源内容变更更新背景金字塔。 | 拖动自己的玻璃时背景上传计数不变，几何连续且没有旧纹理。 |
| 高 DPR 或大面板填充成本高 | 仅绘制玻璃与其投影的外接区域；按实测限制工作缓冲分辨率，先降宽范围环境场的分辨率和更新频率。移动对象时清理旧、新区域与拖尾。 | 以原显示 DPR 重测细白边、圆角、投影和前景；粗场降频后滚动时不能拖色。 |
| 有阻塞或多实例开销 | 把采样计时改异步，移出热路径的同步查询与像素回读。需要前景亮度时可由应用源生成小色样并复用。多实例共用一个 GPU 上下文，密集区域按需批绘。 | GPU 性能之外看主线程、上传和合成轨迹。若主要成本在真正的源更新，单独再测动态底图。 |

**实际量 GPU。** 打开三轮廓对照示例，在 DevTools 的 Snippets 运行 `measure_webgl.js`，再执行以下两条。每条会创建专用离屏目标，驱动三个形状按压，返回真实适配器信息、缓冲尺寸和异步 GPU 查询的分位数。第二条会重发同一底图，衡量新增提交在 GPU 时间线内的工作。来源捕获、CPU 复制、桌面合成、用户感受到的帧间隔须从正常产品路径另测。驱动禁用计时扩展时记录不可用，改用平台 GPU 分析工具。[GPU 计时脚本](../scripts/measure_webgl.js)

```js
await measureGlassDemo()
await measureGlassDemo({upload: true})
```

历史基准在 Windows Intel Graphics / ANGLE D3D11、DPR 1、1000×422 缓冲中运行，每项 120 个有效样本。Chrome 158 的 GPU p95 为 1.38 ms（缓存背景）和 3.31 ms（重传并重建环境场）；Edge 158 分别为 1.55 和 1.37 ms。两条路径均有测量波动，比较优化时要重复采集。历史测试还在 Chrome 最终合成截图中核对了三个形状、三种背景及材质、压力、着色、强度和背景位置的变化。完整应用按[呈现与画质验收](acceptance.md)检查。[Khronos GPU 计时规范](https://registry.khronos.org/webgl/extensions/EXT_disjoint_timer_query_webgl2/) · [Chrome Performance 工具](https://developer.chrome.com/docs/devtools/performance/reference/)
