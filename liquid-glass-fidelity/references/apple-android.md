# Apple 与 Android 原生实现

同一材料系统可以选用不同平台的实现。先确定这块玻璃由谁合成、玻璃下方的画面由谁绘制，以及宿主手中有没有当前帧的背景。如果使用 Apple 的原生 Liquid Glass，让系统负责材质外观。如果需要自己控制采样，按本参考把背景接入渲染管线，再读[自绘材质配方](material.md)调校光学表现。

## iOS、iPadOS 与 macOS

### 采用系统原生材质

用包含 26 系列平台 API 的 SDK 构建，运行时按 `#available(iOS 26.0, macOS 26.0, *)` 或平台专用分支保护。系统导航、工具栏、搜索、菜单和标准控件优先适配系统样式。让滚动内容延伸到控件后方，检查根布局、滚动背景与容器有没有加一块挡住内容的不透明填充。Apple 的系统控件与玻璃效果会自行合成视图层级背后的画面，无需在滚动或拖动期间取图、传入纹理或叠加自绘折射、模糊、白边和高光。使用语义前景色，给正文和大内容面保留可读的内容背景。[Apple 采用 Liquid Glass 指南](https://developer.apple.com/documentation/technologyoverviews/adopting-liquid-glass) · [WWDC25 材质适配](https://developer.apple.com/videos/play/wwdc2025/219/)

| 技术栈 | 自定义悬浮控件 | 相邻玻璃及形变 |
| --- | --- | --- |
| SwiftUI | 在 `padding` 和 `frame` 确定几何后，对内容使用 `.glassEffect(glass, in: shape)`。普通按钮可用 `.buttonStyle(.glass)` 或 `.glassProminent`。 | 同组控件使用一个 `GlassEffectContainer(spacing:)`。跨层级增删用稳定的 `glassEffectID(_:in:)` 和 `@Namespace`，用 `withAnimation` 驱动，较远的元素可用 `.materialize`。需要合并为一个共同轮廓时使用 `glassEffectUnion(id:namespace:)`。 |
| UIKit | `UIGlassEffect(style: .regular)` 置入 `UIVisualEffectView(effect:)`，将按钮、标签等作为 `contentView` 子视图，加布局约束决定形状和尺寸。需要触摸反馈时在赋值前设 `effect.isInteractive = true`。 | 将各玻璃视图放入使用 `UIGlassContainerEffect` 的外层 `UIVisualEffectView.contentView`，用 `spacing` 调开始融合的距离。保持效果视图及其祖先的 `alpha` 为 1，使用平台支持的视图过渡。 |
| AppKit | macOS 26+ 用 `NSGlassEffectView` 的 `contentView`、`cornerRadius`、`style` 和 `tintColor` 配置面与前景。macOS 27+ 才能在 AppKit 上设置 `effectIsInteractive`，使用相应 SDK 并做版本判断。26 上可用系统按钮反馈或 SwiftUI 交互玻璃。 | 同组 `NSGlassEffectView` 放在 `NSGlassEffectContainerView` 下，用 `spacing` 定义子效果何时开始融合。[AppKit 交互属性及可用版本](https://developer.apple.com/documentation/appkit/nsglasseffectview/effectisinteractive.md) |

[SwiftUI 自定义玻璃](https://developer.apple.com/documentation/swiftui/applying-liquid-glass-to-custom-views) · [UIKit 单个效果](https://developer.apple.com/documentation/uikit/uiglasseffect) · [UIKit 效果组](https://developer.apple.com/documentation/uikit/uiglasscontainereffect) · [AppKit 单个效果](https://developer.apple.com/documentation/appkit/nsglasseffectview) · [AppKit 效果组](https://developer.apple.com/documentation/appkit/nsglasseffectcontainerview)

`variant` 映射到支持位置的 `.regular` 或 `.clear`。默认 `regular`，让系统按背景、尺寸和环境适配。`clear` 适合玻璃浮在丰富的媒体内容上且遮挡会损失细节的场景，需验证局部底图减光和前景对比。同一组控件保持一致的变体。`tint` 走原生 `Glass.tint(_:)` 或对应 `tintColor`，用于少量有明确语义的控件。`interactive` 启用系统玻璃反馈，控件本身仍使用 `Button`、`UIControl`、`NSControl` 或对应的平台焦点、禁用和辅助功能语义。`strength` 留给自绘材质，公开原生接口由系统决定折射强度。[Apple 材质指南](https://developer.apple.com/design/human-interface-guidelines/materials) · [SwiftUI Glass](https://developer.apple.com/documentation/swiftui/glass)

SwiftUI 自定义浮动控件可以把一个普通 `Button` 的标签交给原生玻璃。由应用的可观察设置构造一次共享的 `Glass` 值（如 `.regular.interactive()`），让父视图将它传给全部形状。调用处放在真实背景上方，需要协同形变时放进同一个 `GlassEffectContainer`。

```swift
@available(iOS 26.0, macOS 26.0, *)
func floatingButton(_ title: String, glass: Glass, action: @escaping () -> Void) -> some View {
    Button(action: action) {
        Text(title)
            .padding(.horizontal, 16)
            .frame(minHeight: 44)
            .glassEffect(glass, in: Capsule())
    }
    .buttonStyle(.plain)
}
```

原生材质随系统外观及辅助功能设置变化。iOS 26.1 和 macOS Tahoe 26.1 引入系统的 Clear／Tinted 外观选择，它与组件的 `variant` 和应用的 `tint` 对应不同层级的设置。验收时切换设备设置观察原生表现。自己的布局、前景和替代材质通过 SwiftUI `accessibilityReduceTransparency`、`colorSchemeContrast`、`accessibilityReduceMotion`，或 UIKit `UIAccessibility`、`UITraitCollection.accessibilityContrast`、AppKit `NSWorkspace` 辅助功能 API 响应变化。AppKit 从 `NSWorkspace.shared.notificationCenter` 观察 `accessibilityDisplayOptionsDidChangeNotification` 后重读值。减少透明时选择实色可读的底板，增加对比时增强分隔和文字对比，减少动态效果时关闭自绘弹簧、视差和连续形变，继续用清晰的颜色或轮廓反馈状态。[iOS 更新记录](https://support.apple.com/en-us/123075) · [macOS 更新记录](https://support.apple.com/en-mide/122868) · [SwiftUI 可访问外观](https://developer.apple.com/documentation/swiftui/accessible-appearance) · [UIKit 辅助功能](https://developer.apple.com/documentation/uikit/uiaccessibility) · [AppKit 显示选项通知](https://developer.apple.com/documentation/appkit/nsworkspace/accessibilitydisplayoptionsdidchangenotification)

从容器实际布局取玻璃尺寸和内容安全区域，缩放窗口、横竖切换、分屏、大字号或工具栏折叠后重新检查圆角、间距、可操作范围和背景覆盖。需要与窗口、侧栏、浮层边角同心时，可用 SwiftUI 26 的 `.rect(corner: .containerConcentric)`。缩放或迁移控件保留语义状态与动画身份，验收静止、鼠标悬停（设备支持时）、按压到释放、聚焦、取消和禁用。将同一个交互区的玻璃放进一个效果容器，减少渲染遍数。应用自行驱动的动画在窗体不可见、场景非活动或动画已收敛时停止提交。[WWDC25 SwiftUI 布局与形变](https://developer.apple.com/videos/play/wwdc2025/323/) · [SwiftUI 性能分析](https://developer.apple.com/documentation/swiftui/performance-analysis)

### 兼容系统与应用自绘

- **旧版系统或兼容模式。** iOS 用 `UIVisualEffectView(effect: UIBlurEffect(style: .systemMaterial))`，或在支持 `Material` 的 SwiftUI 中用 `.background(.regularMaterial, in: shape)`。macOS 用语义化 `NSVisualEffectView.material`，窗内采样选 `.withinWindow`，窗口后方由系统模糊选 `.behindWindow`。根据具体材质用途选混合模式，例如 titlebar 材质用 `.withinWindow`。这些路径提供系统模糊与半透明。需要保留可读性而无合适背景时，用主题的实色底板。[UIKit UIBlurEffect](https://developer.apple.com/documentation/uikit/uiblureffect) · [SwiftUI Material](https://developer.apple.com/documentation/swiftui/material) · [AppKit 混合模式](https://developer.apple.com/documentation/appkit/nsvisualeffectview/blendingmode-swift.property)
- **应用控制下方绘制并确实需要自定义折射。** 预先将场景、图片或自身绘制的内容输出为未包含玻璃与玻璃前景的源。SwiftUI `layerEffect` 只可采样附着视图的栅格化层。将同一个纯 SwiftUI 背景用相同滚动和变换重绘到玻璃区域加采样余量，先 `layerEffect` 再用玻璃路径裁切，按最大位移加滤波半径填写 `maxSampleOffset`。效果层和前景分别绘制，效果副本退出命中与辅助功能树。UIKit／AppKit 支撑的视图可能无法栅格化到 SwiftUI 着色层。Metal 渲染器可先把应用背景渲染到共享的 `MTLTexture`，再在下一渲染通道采样该纹理绘制玻璃，最后合成清晰控件。对齐点、设备像素、窗口和离屏纹理的坐标及缩放，背景变化后在同一帧提交新数据。背景无法获得时使用系统材料或实色底板。[SwiftUI layerEffect](https://developer.apple.com/documentation/swiftui/view/layereffect(_:maxsampleoffset:isenabled:)) · [Metal MTLTexture](https://developer.apple.com/documentation/metal/mtltexture)
- **验收图从实际合成画面取。** iOS／iPadOS 用设备或模拟器的整屏截图、`XCUIScreen.main.screenshot()`。`UIVisualEffectView` 子树快照可能丢失效果，Apple 要求截包含它的 `UIWindow` 或 `UIScreen`。macOS 也以系统截图或实际窗口录屏为准。测试 `.behindWindow` 时记录壁纸或其后的测试窗，用屏幕画面检验窗口后方效果。`ImageRenderer` 可用来导出纯 SwiftUI 绘制示例，Core Animation 合成层及多数 UIKit／AppKit 视图会出现占位或缺失。[UIVisualEffectView 截图说明](https://developer.apple.com/documentation/uikit/uivisualeffectview) · [XCUIScreen](https://developer.apple.com/documentation/xcuiautomation/xcuiscreen) · [ImageRenderer](https://developer.apple.com/documentation/swiftui/imagerenderer) · [macOS 截图与录屏](https://support.apple.com/guide/mac-help/take-a-screenshot-mh26782/mac)

## Android Views 与 Jetpack Compose

Android 的公开窗口模糊和 shader API 可以实现各自的材质方案。以应用能否提供正确的背景帧决定方案。保留 Material 3 或 Views 的交互、主题和控件语义，把自绘玻璃限制到有实际用途的浮层或控件。

| 能力 | 何时选用 | 背景来源与交付 |
| --- | --- | --- |
| API 33+ `RuntimeShader` 与硬件加速绘制 | 同窗自绘折射，应用有背景图片、绘图模型或渲染场景 | 缓存 shader 和 `Paint`，用 `setInputShader("backdrop", bitmapShader)` 绑定应用给出的帧，在 AGSL 中 `backdrop.eval(pixel)`。OpenGL ES／Vulkan 等既有渲染器可直接采样其离屏纹理，省去 CPU 位图中转。 |
| API 31+ `RenderEffect.createBlurEffect` | 同窗替代材质，有专门绘制背景副本的层 | 只模糊该 View 或 `RenderNode` 的绘制内容。Compose 的 `Modifier.blur` 也作用于自己的层。把重新绘制或录制的背景放进这一层，预留采样余量后裁边，再把控件前景放在外面。 |
| API 31+ 窗口模糊 | 浮动透明 `Window`（如对话框）需要系统合成后方其他窗口 | `Window.setBackgroundBlurRadius` 局限在窗口范围，由背景 drawable 定义边缘。`FLAG_BLUR_BEHIND` 配合 `setBlurBehindRadius` 模糊窗口后面更大的画面。监听 `WindowManager.addCrossWindowBlurEnabledListener` 并在窗口离开时移除。GPU 限制或省电模式关闭模糊时，提高浮层底色不透明度，必要时调整后方遮暗。 |
| 背景不可获得或着色器条件不足 | 旧系统、软件画布、受保护或外部内容无法取样，或实测成本过高 | 使用已经批准的静态底图重绘、普通半透明或遵循主题的实色表面，根据背景选择对比度。 |

[Android AGSL 使用说明](https://developer.android.com/develop/ui/views/graphics/agsl/using-agsl) · [RenderEffect 的输入](https://developer.android.com/reference/android/graphics/RenderEffect) · [Android 窗口模糊](https://source.android.com/docs/core/display/window-blurs) · [WindowManager 模糊状态](https://developer.android.com/reference/android/view/WindowManager#isCrossWindowBlurEnabled())

### 同窗背景如何接入

1. 在背景组件绘制后、玻璃绘制前取得源帧。同一张图片可以复用位图与它的 crop/scale 参数。动态自绘场景从相同的 `drawScene` 绘制到可复用的、带外延的离屏目标。Views 可把自有绘制命令录到 `RenderNode.beginRecording()` 与 `endRecording()`，再用硬件 `Canvas.drawRenderNode()` 放入背景副本层。Compose 可在背景处 `drawWithContent`，用调用 `rememberGraphicsLayer()` 得到的 `layer.record { this@drawWithContent.drawContent() }` 录制，再 `drawLayer(layer)` 显示，并在独立绘制层按同一偏移重放。录制层是绘制指令，能直接重放到接收 `RenderEffect` 的硬件层。`GraphicsLayer.toImageBitmap()` 可用于静止、低频更新或验收，由应用明确传给着色器。[RenderNode](https://developer.android.com/reference/android/graphics/RenderNode) · [Compose 绘制修饰符](https://developer.android.com/develop/ui/compose/graphics/draw/modifiers) · [Compose GraphicsLayer](https://developer.android.com/reference/kotlin/androidx/compose/ui/graphics/layer/GraphicsLayer)
2. 背景副本与玻璃状态要来自一致的场景时刻。背景内容、滚动、变换、尺寸或密度变化后更新相应输入。仅玻璃移动且背景源仍覆盖当前采样区时，只更新位置变换和着色参数。可平移的场景用 `源像素坐标 = (玻璃原点 + 玻璃局部坐标 + 折射位移 - 源区域原点) × 源缩放`，其中各距离在同一坐标系。存在旋转、缩放或嵌套滚动时，先将玻璃局部坐标和位移映射到背景坐标，再转源像素。范围覆盖整个玻璃及两侧最大偏移与模糊核，玻璃路径最后裁切。前景按原控件画法绘制在其上。
3. `RenderEffect.createRuntimeShaderEffect(runtimeShader, "backdrop")` 自动把安装效果的节点内容赋给 `backdrop`。选择这条路径时，先把保留了采样余量的背景副本绘制进被处理的节点，再应用效果。采样范围限于该节点内的内容，同窗兄弟节点、窗口和独立 `SurfaceView` 的图像都需要从源显式接入。独立 Surface 若有授权且内容可复制，可在确有需要的低频场景用 `PixelCopy`，它异步读取最近排队的缓冲区。处理首帧未就绪、不同步、硬件保护和其他复制失败。高频视频需要播放器或渲染器本身供帧，无法控制则用替代材质。[Android RenderEffect API](https://developer.android.com/reference/android/graphics/RenderEffect) · [PixelCopy](https://developer.android.com/reference/android/view/PixelCopy)

### AGSL 接线示例

以下只用于先验证 Android 折射输入和坐标。示例假设形状是从 `(0, 0)` 起的圆角矩形，玻璃坐标和背景区域原点已对齐到同一未旋转坐标系，`sourceScale` 由离屏位图像素密度决定。完整材质用相同边界继续加入不同采样分支、色调和边缘光，叠加控件前景前独立验证纯位移。`RuntimeShader` 返回预乘颜色，直接采样 `BitmapShader` 保留颜色管理和预乘处理。[RuntimeShader 坐标、颜色与 Alpha](https://developer.android.com/reference/android/graphics/RuntimeShader) · [BitmapShader 滤波模式](https://developer.android.com/reference/android/graphics/BitmapShader)

```glsl
uniform shader backdrop;
uniform float2 size;
uniform float2 sourceOrigin;
uniform float2 sourceScale;
uniform float radius;
uniform float edgeWidth;
uniform float displacement;

float distanceToRoundedRect(float2 p) {
    float2 q = abs(p - size * 0.5) - (size * 0.5 - float2(radius));
    return length(max(q, float2(0.0))) + min(max(q.x, q.y), 0.0) - radius;
}

half4 main(float2 p) {
    float depth = -distanceToRoundedRect(p);
    float edge = 1.0 - smoothstep(0.0, edgeWidth, depth);
    float2 gradient = float2(
        distanceToRoundedRect(p + float2(0.5, 0.0)) -
            distanceToRoundedRect(p - float2(0.5, 0.0)),
        distanceToRoundedRect(p + float2(0.0, 0.5)) -
            distanceToRoundedRect(p - float2(0.0, 0.5))
    );
    float2 normal = gradient / max(length(gradient), 0.0001);
    return backdrop.eval((sourceOrigin + p - normal * edge * displacement) * sourceScale);
}
```

```kotlin
// API 33+，在专门用于玻璃效果的硬件加速 Canvas 中执行。
val runtimeShader = RuntimeShader(refractionSource)
val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { shader = runtimeShader }

// 背景生产者交付新 Bitmap 时绑定，帧可复用时保留原 Shader。
val backdrop = BitmapShader(frame.bitmap, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP)
backdrop.setFilterMode(BitmapShader.FILTER_MODE_LINEAR)
runtimeShader.setInputShader("backdrop", backdrop)

// 根据当前布局、背景区域和交互状态更新。
val cornerRadius = radiusPx.coerceIn(0f, minOf(widthPx, heightPx) / 2f)
runtimeShader.setFloatUniform("size", widthPx, heightPx)
runtimeShader.setFloatUniform("sourceOrigin", glassLeftPx - sourceLeftPx, glassTopPx - sourceTopPx)
runtimeShader.setFloatUniform("sourceScale", sourceScaleX, sourceScaleY)
runtimeShader.setFloatUniform("radius", cornerRadius)
runtimeShader.setFloatUniform("edgeWidth", edgeWidthPx.coerceAtLeast(0.5f))
runtimeShader.setFloatUniform("displacement", displacementPx)
canvas.drawRoundRect(0f, 0f, widthPx, heightPx, cornerRadius, cornerRadius, paint)
```

实际 View／Compose 用硬件加速检查和版本分支保护 API 33 路径。把 shader 初始化移到对象或 `remember` 缓存，传数值变化时更新 uniforms。复用合适大小的离屏目标，避免每个控件每帧分配位图、上传整个窗口纹理或重新编译 shader。GPU 路径无法直接复用应用场景纹理时，先测试把小块源区域保持在 GPU 上的方式，再权衡低频重绘和低分辨率。不要为背景效果启动持续的整窗截图循环。[Android 硬件加速](https://developer.android.com/develop/ui/views/graphics/hardware-accel) · [Android AGSL 使用说明](https://developer.android.com/develop/ui/views/graphics/agsl/using-agsl)

### 设置、交互与性能验收

- `variant`、`tint`、`strength`、`interactive` 从应用级设置传给自绘材质实例。随 Material 3 主题或宿主 Views 的深浅色主题替换前景、分隔和面色。API 34+ 自绘分支可监听 `UiModeManager` 对比度，把用户偏好与应用的 `increasedContrast` 合并。`reducedTransparency` 由应用暴露或沿用产品辅助功能设置，使玻璃换成实色、关闭位移。`reduceMotion` 由宿主驱动，尊重平台动画时长缩放，Views 手写时间线可在 API 26+ 检查 `ValueAnimator.areAnimatorsEnabled()`。使用 Compose `InteractionSource` 或 View 状态获取 hover、焦点、按压和禁用。取消、拖出和失焦能收回压力响应，禁用用充分对比的稳定状态，保留键盘焦点和 TalkBack 能操作的控件。[UiModeManager 对比度](https://developer.android.com/reference/android/app/UiModeManager#getContrast()) · [ValueAnimator 动画状态](https://developer.android.com/reference/android/animation/ValueAnimator#areAnimatorsEnabled()) · [Compose InteractionSource](https://developer.android.com/reference/kotlin/androidx/compose/foundation/interaction/InteractionSource)
- 根据实际窗口宽高类别、insets、折叠姿态和设备密度重算布局、玻璃轮廓和源区域。测试竖横屏、平板或折叠屏展开、分屏、字体放大、滚动越过高对比细节和交互取消。用 Android Studio 或 `adb exec-out screencap -p` 获取实际输出，移动和融合录一段连续画面。同一场景对照关闭效果、模糊和折射，逐项验证玻璃内背景与外部连续，轮廓之外无彩边，标签在极亮与极暗背景下仍清楚。[窗口大小类别](https://developer.android.com/develop/adaptive-apps/guides/use-window-size-classes) · [ADB 截图与录屏](https://developer.android.com/tools/adb#screencap)
- Apple 用 Instruments 的 Animation Hitches 检查帧提交、渲染及 GPU，必要时加 SwiftUI 分析区分布局重算和合成。Android 用 Macrobenchmark `FrameTimingMetric` 对照相同设备和滚动／拖动脚本，记录 `frameDurationCpuMs` 及 API 31+ 的 `frameOverrunMs` 的 p95／p99，再在系统跟踪中定位 UI、RenderThread 或 GPU 的时间。覆盖目标系统低档真机、运行时关闭窗口模糊与常用高刷新率，分别记录首帧、持续交互和静止。性能回退先减少特效像素、背景更新频率或效果数量，再考虑换低档材质。仅能静态审阅时，记录已核对的 API 与未在目标设备上运行的项目。[Apple Instruments 响应性指南](https://developer.apple.com/documentation/xcode/improving-app-responsiveness) · [Android Macrobenchmark 帧计时](https://developer.android.com/topic/performance/benchmarking/macrobenchmark-metrics#frametimingmetric)
