# Windows 与 Linux 实现

移植的验收目标是同一帧真实背景经过玻璃轮廓后产生连续位移。先用应用可重复绘制的背景建一张可采样纹理，证明直边、圆角和受压变形，再接入产品背景源。在 Windows 上可从[原生 HLSL 光路与 Direct3D 11 对照](d3d11.md)开始。这里的桌面取景、窗口合成和 Linux 移植仍是实现建议，需在实际宿主复测。

以[共享光路](../assets/webgl2/optics.js)、[几何轮廓](../assets/webgl2/contour.js)和[网格及渲染器](../assets/webgl2/renderer.js)为移植依据。在[自由测试页](../assets/webgl2/lab.html)记录桌面端要复跑的输入状态。移植完成后另取未见过的图片与轮廓，不用参考图反推参数。

| 背景来源 | 应用可以做的事 |
| --- | --- |
| 窗内图像、卷动列表、视频或自绘场景 | 将玻璃下面的内容画进共享纹理，由着色器做折射、柔化与边缘照明。 |
| 应用拥有的桌面背景画面，或在产品场景中由用户选定的采集流 | 将实际帧送进同一管线，按纹理的范围、位置、时间戳和颜色空间更新取样映射。 |
| 由操作系统或桌面合成器管理的其他窗口 | 可用系统模糊时采用系统材质。需要真实像素偏折时，取决于是否存在合适且可用的像素来源。 |

## 两个平台共用的渲染顺序

1. 背景以玻璃下方一层的真实绘制顺序进入 `backdrop`。静态背景、动态源及绘制区域分别记录版本。只在源改变时重绘纹理或重建层级。准备局部和宽范围的柔化采样，取样区域覆盖最大折射偏移和滤波半径。多个组件共享同一来源和缓存。输出目标与源纹理分开。
2. 在同一规则网格上，根据圆角族解析距离或自由路径的几何距离求曲面。按短边归一化，用[整面方程](material.md#整面曲率与按压)求高度势和梯度，再由全局压力、触点力矩和整面拱高在顶点求法线。用折射率和当前高度计算光线在背板的落点。裁切、命中与可视几何使用同一布局快照。将位移向量应用线性变换，平移只加到取样原点。
3. 片元按插值后的落点对称采样背景，在同一颜色空间合成消光、菲涅耳反射、触点光与投影。改变壁纸时检查法线和位移是否不变。按覆盖率抗锯齿，依宿主要求处理预乘 alpha，最后绘制文字、图标和焦点框。

```text
frame = snapshot(backdropRevision, sourceFromWindow, deviceScale, shapes, interaction)
if backdropTexture.version != frame.backdropRevision:
    renderBackgroundToTexture(backdropTexture, frame)
    prepareSamplingLevels(backdropTexture)

clearOutput()
if outputOwnsBackground:
    drawBackgroundToOutput(backdropTexture)
for shape in shapesInPaintOrder:
    contour = distanceGeometry(shape.bounds, shape.radius, shape.path)
    vertices = traceSurface(contour, shape.transform, shape.pressure, shape.contact, sharedMaterial)
    drawContactShadow(contour)
    sourceUV = toTextureUV(frame.sourceFromWindow, vertices.windowPosition)
    deltaUV = toTextureDelta(frame.sourceFromWindow, vertices.offset)
    drawGlass(contour, sample(backdropTexture, sourceUV + deltaUV), sharedMaterial)
drawForeground()
present()
```

独立的透明桌面窗口只绘制玻璃轮廓、阴影和前景。若玻璃面已经按真实底图计算了最终光色，内部可用全覆盖，轮廓边缘按抗锯齿覆盖输出 alpha。给已经合成过底图的内部降低 alpha，会在窗口合成时再叠一次底图，出现第二重条纹。

先使用同一材质测试至少两种宽高比和两种尺度。重叠时明确哪一层是实际背景。如果后一片玻璃需要折射前一片玻璃的结果，在两次绘制之间通过独立中间纹理传递需要的区域。

## Windows

1. **准备原生目标。** Win32 方案使用 Windows SDK、D3D11、DXGI 与 DirectComposition。C++ 链接 `d3d11.lib`、`dxgi.lib`、`dcomp.lib`。建立硬件设备，使用 Direct2D 绘制背景时带 `D3D11_CREATE_DEVICE_BGRA_SUPPORT`。DirectComposition 的 Win32 API 下限为 Windows 8。按项目支持的 Windows 版本测试，运行时检查设备和交换链创建结果。现有 WinUI 3 项目可用 `SwapChainPanel` 输出已合成的窗内画面，在交换链内先绘背景并合成玻璃，再由 XAML 绘制前景。需要向窗口外呈现逐像素透明度时，参照下文的 Win32 透明合成目标。 [DirectComposition 设备](https://learn.microsoft.com/en-us/windows/win32/api/dcomp/nf-dcomp-dcompositioncreatedevice)、[DXGI 合成交换链](https://learn.microsoft.com/en-us/windows/desktop/api/dxgi1_2/nf-dxgi1_2-idxgifactory2-createswapchainforcomposition)、[WinUI 3 SwapChainPanel 接入与限制](https://learn.microsoft.com/en-us/windows/windows-app-sdk/api/winrt/microsoft.ui.xaml.controls.swapchainpanel?view=windows-app-sdk-1.4)。
2. **渲染背景并移植着色器。** 建共享 `Texture2D`、RTV、SRV 和线性 `CLAMP` sampler。把 Web 的轮廓顶点计算与片元计算移到 HLSL VS/PS，显式纹理级别用 `SampleLevel`，自定义距离场可用 `Load` 取邻点并插值。用常量缓冲传入窗口到背景纹理的变换、场景纹理尺寸、轮廓和交互状态。将纹理从 RTV 解绑后再绑定为 SRV。若由 D3D 自动生成 mip，纹理需同时标记 `D3D11_BIND_RENDER_TARGET`、`D3D11_BIND_SHADER_RESOURCE` 和 `D3D11_RESOURCE_MISC_GENERATE_MIPS`。将背景移位和模糊分别验证，保留可直接比较的零位移开关。 [D3D11 GenerateMips](https://learn.microsoft.com/en-us/windows/win32/api/d3d11/nf-d3d11-id3d11devicecontext-generatemips)。
3. **合成到窗口。** Win32 用同一 DXGI 设备建立 `IDCompositionDevice`，为 `HWND` 建目标和根视觉。`CreateSwapChainForComposition` 采用 `FLIP_SEQUENTIAL`、`STRETCH`、双缓冲、单采样，透明目标使用 `DXGI_ALPHA_MODE_PREMULTIPLIED`。常用 SDR 格式是 `B8G8R8A8_UNORM`。将交换链设为 visual 内容，树变更时 `Commit`，每帧由交换链提交。一个完全由 DirectComposition 绘制的独立透明 HWND 可用 `WS_EX_NOREDIRECTIONBITMAP`，以 `(0,0,0,0)` 清屏，混合因子用 `ONE, INV_SRC_ALPHA`。已有不透明窗内管线也可直接合成至其现有输出。`WM_SIZE` 重建尺寸相关资源，Per-Monitor DPI 下按 `WM_DPICHANGED` 更新像素缓冲和设备独立坐标的映射。设备丢失时同时重建背景、着色器资源和输出链。 [DirectComposition 合成](https://learn.microsoft.com/en-us/windows/win32/directcomp/basic-concepts)、[窗口扩展样式](https://learn.microsoft.com/en-us/windows/win32/winmsg/extended-window-styles)、[DXGI Alpha](https://learn.microsoft.com/en-us/windows/win32/api/dxgi1_2/ne-dxgi1_2-dxgi_alpha_mode)、[DPI 变化](https://learn.microsoft.com/en-us/windows/win32/hidpi/wm-dpichanged)、[设备丢失](https://learn.microsoft.com/en-us/windows/uwp/gaming/handling-device-lost-scenarios)。
4. **选择窗口外的来源和降级。** 若产品本来就有采集流程，可用 Windows 10 1803 起提供的 `Windows.Graphics.Capture`，通过 `GraphicsCaptureSession.IsSupported()`、系统选择器和 `Direct3D11CaptureFramePool` 获取用户选定的显示器或窗口。按 `ContentSize` 使用有效区域，将帧在归还前复制进自有纹理。匹配合成窗与来源的坐标、尺寸和颜色空间。若采集源含输出本身、被撤回或取样范围不够，切到降级。Windows 11 build 22621 起，Win32 可通过 `DWMWA_SYSTEMBACKDROP_TYPE` 使用 `DWMSBT_TRANSIENTWINDOW` 的桌面 Acrylic。WinUI 3 的 `Window.SystemBackdrop` 和 `DesktopAcrylicBackdrop` 从 Windows App SDK 1.3 提供，仍需检查目标系统的材质支持。Acrylic 提供系统模糊。长期主窗可用不透明 Mica。透明材质不可用时使用满足对比度的实色。 [采集 API 版本](https://learn.microsoft.com/en-us/uwp/api/windows.graphics.capture.graphicscapturesession?view=winrt-26100)、[采集帧与选择器](https://learn.microsoft.com/en-us/windows/apps/develop/media-authoring-processing/screen-capture)、[DWM 版本与材质](https://learn.microsoft.com/en-us/windows/win32/api/dwmapi/ne-dwmapi-dwm_systembackdrop_type)、[WinUI 3 系统背景](https://learn.microsoft.com/en-us/windows/apps/develop/ui/system-backdrops)、[DesktopAcrylicBackdrop 版本](https://learn.microsoft.com/en-us/windows/windows-app-sdk/api/winrt/microsoft.ui.xaml.media.desktopacrylicbackdrop?view=windows-app-sdk-1.8)。

## Linux

1. **准备 Qt 6 Quick 和 ShaderTools。** 先用包含 `underlay`、玻璃效果、前景控件的 QML 窗口，测试 OpenGL 或 Vulkan 图形后端。Qt Quick 6 经 RHI 选择后端。`ShaderEffectSource` 引用玻璃下方的 `underlay`，背景源排除玻璃和前景，保持无采样环路。保留原背景绘制时让纹理提供节点不参与可见绘制。静态底可用 `live: false` 配合 `scheduleUpdate()`，有视频或滚动时把纹理更新与场景帧同步。多片玻璃共享 `sourceItem` 的同一离屏结果。若裁剪 `sourceRect`，从 `mapToItem(underlay, …)` 得出的坐标中减去裁剪原点再归一化。`textureSize` 以物理像素设置，布局和轮廓以逻辑像素描述。用单独的非对称测试图检查 UV 上下方向。 [ShaderEffectSource](https://doc.qt.io/qt-6/qml-qtquick-shadereffectsource.html)、[RHI 后端](https://doc.qt.io/qt-6/qtquick-visualcanvas-adaptations.html)、[Qt 高 DPI](https://doc.qt.io/qt-6/highdpi.html)。
2. **编译并呈现光学。** 在 CMake 载入 `Qt6::Quick` 和 `ShaderTools`，用 `qt_add_shaders(app glass_shaders PREFIX /glass FILES optics/glass.frag)`。`ShaderEffect.fragmentShader` 指向生成的 `qrc:/glass/optics/glass.frag.qsb`。顶点使用默认着色器时，在 `std140`、binding 0 中先声明 `qt_Matrix`、`qt_Opacity`，采样器从 binding 1 开始。片元输出预乘 RGBA 并乘 `qt_Opacity`。原型可从圆角距离与梯度重建局部法线及距边深度。完整光路可用 `QSGGeometryNode` 和 `QSGMaterialShader` 实现，向规则网格顶点传递解析轮廓或几何距离，插值后的落点供片元采样。需要显式 mip 采样时，启用源纹理 mip 并选择可编译相应指令的 GLSL 变体，例如 GLSL ES 300 与桌面 GLSL 330。较低能力后端可改用独立的局部与宽范围缩小纹理。软件图形后端使用普通 Qt Quick 图元呈现实色及阴影。 [ShaderEffect 着色器约定](https://doc.qt.io/qt-6/qml-qtquick-shadereffect.html)、[qt_add_shaders 编译目标](https://doc.qt.io/qt-6/qt-add-shaders.html)、[Qt Quick Scene Graph](https://doc.qt.io/qt-6/qtquick-visualcanvas-scenegraph.html)、[软件后端限制](https://doc.qt.io/qt-6/qtquick-visualcanvas-adaptations-software.html)。
3. **按会话探测窗口外模糊。** 在 Wayland 上检查 `wl_registry` 是否公布 `ext_background_effect_manager_v1`，并监听 `capabilities` 的 `blur` 位。为同一个 `wl_surface` 只建一个效果对象，向 `set_blur_region` 提交表面局部坐标的区域，在下一次 `wl_surface.commit` 生效。工具包管理窗口缓冲时，让工具包在相应帧提交。使用有 alpha 的窗口，把圆角内部的模糊区域和外部阴影分开。协议处于测试阶段，运行时能力可能变化。已有 KDE 集成可用 `KWindowEffects::isEffectAvailable(BlurBehind)` 和 `enableBlurBehind`，并验证目标 Wayland 或 X11 后端的实际响应。平台公布的模糊由合成器执行。它没有给应用传回折射所需的背景纹理。缺少可用能力时用实色。 [Wayland 协议 XML](https://github.com/wayland-mirror/wayland-protocols/blob/main/staging/ext-background-effect/ext-background-effect-v1.xml)、[KDE 模糊 API](https://api.kde.org/kwindoweffects.html)。
4. **使用显式采集或自有合成器时。** 遵循已有采集体验，经 XDG ScreenCast portal 创建会话、选择来源并打开 PipeWire 流。将合适的帧导入自己的纹理，按流的来源范围、尺寸和坐标换算。合成器决定可用来源。用户拒绝或停止共享、流含输出本身或坐标无法可靠匹配时，切换系统背景或实色。若产品本身拥有 Wayland 合成器，可在合成器内把目标 surface 下方的实际层合成进单独纹理，在绘制该 surface 前处理折射。这条路属于合成器开发。 [XDG ScreenCast](https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.ScreenCast.html)、[Qt Wayland Compositor](https://doc.qt.io/qt-6/qtwaylandcompositor-index.html)。

## 图形与性能验收

| 检查 | 操作与证据 |
| --- | --- |
| 背景来源与边缘位移 | 在背后同时放非对称条纹、小间距网格和有明显特征的照片。保留零位移和真实位移的原尺寸截图，使用同一帧底图。让已知条纹跨过直边、圆角、玻璃中心，比较条纹偏移与连续性，再反向移动背景。仅柔化对比度时，应记录为模糊路径。 |
| 形变与帧同步 | 圆、胶囊、圆角矩形和自由轮廓共用同一组材质参数，录下悬停、按下、拖动、释放和背景滚动。核对可视轮廓与背景采样是否同帧，释放是否回到原位。检查高频纹理边界是否闪烁，文字是否稳定，圆角是否有黑边或白边。 |
| 能力与降级 | Windows 记录 OS build、GPU、目标刷新率、主题和 DPI，跨不同 DPI 的屏幕拖动。Linux 记录会话类型、合成器、Qt 与后端，在计划支持的 Wayland/X11 会话和分数缩放下检查。模拟设备或来源失效、系统透明关闭、软件渲染、减少动态效果和高对比度。核对操作、焦点与文字对比仍可用。 |
| 瓶颈与帧呈现 | 记录静置、连续拖动、滚动底图、多片同屏四种场景，每种采集一段重复的轨迹。报告 CPU 帧时间、GPU pass 时间、呈现间隔和掉帧的统计，建议保留 p50/p95/p99。记录背景更新次数、影响面积和纹理开销。以实际刷新率作为目标，例如 60 Hz 每帧约 16.67 ms，120 Hz 约 8.33 ms。GPU 抓帧检查纹理、着色器和混合，另用实际窗口录屏或截图核对最终合成。 |

- Windows 可用 D3D11 调试层和 RenderDoc 检查绑定状态及中间纹理，以 PresentMon 检查呈现节奏，再用 GPUView 定位 DWM、GPU 队列及同步问题。采用 D3D12 时可用 PIX GPU Capture 检查 pass。 [D3D11 调试层](https://learn.microsoft.com/en-us/windows/win32/direct3d11/using-the-debug-layer-to-test-apps)、[RenderDoc](https://github.com/baldurk/renderdoc)、[PresentMon](https://github.com/GameTechDev/PresentMon)、[GPUView](https://learn.microsoft.com/en-us/windows-hardware/drivers/display/using-gpuview)、[PIX GPU Captures](https://devblogs.microsoft.com/pix/gpu-captures/)。
- Linux 可用 `QSG_INFO=1` 检查实际后端，`QSG_RENDER_TIMING=1` 查看渲染线程阶段，RenderDoc 抓取应用的 Vulkan/OpenGL 帧。用 `wayland-info` 与调试环境的 `WAYLAND_DEBUG=client` 检查全局协议、能力和请求。若要定量测量 Wayland 的呈现间隔，有 `wp_presentation` 时读取实际呈现反馈。Qt Quick 的帧交换信号用于观察应用节奏。 [Qt Scene Graph 诊断](https://doc.qt.io/qt-6/qtquick-visualcanvas-scenegraph-renderer.html)、[RenderDoc](https://github.com/baldurk/renderdoc)、[Wayland 呈现反馈协议](https://github.com/wayland-mirror/wayland-protocols/blob/main/stable/presentation-time/presentation-time.xml)。
