# 同一画布上的多组玻璃

按[接入自绘场景](web.md#接入自绘场景)加载 `contour.js`、`optics.js`、`renderer.js`。为透明叠加画布分配独立的 WebGL 2 上下文。同一张底图、同一组材质和坐标变换可以共用一次 `draw`。需要独立滚动或切换网格时，按前后顺序分批绘制。

## 一个固定面板和一个滚动按钮

下面的舞台宽 320、高 144，源图宽 480、高 144。左侧显示原图，右侧内容向左滚动 80 个单位，因此右侧舞台上的 x 对应源图的 x + 80。宿主按相同裁切绘制真实底图，两个控件各自在所属区域内取样。画布的绘制缓冲可以按 DPR 放大。

```js
const glass = createGlassRenderer(overlay, {outlineCacheSize: 8});
const world = [0, 0, 320, 144];
const fixed = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const scrolled = [1, 0, 0, 0, 1, 0, 80, 0, 1];
glass.setBackdrop(source);

function paint(press) {
  glass.draw([{x: 20, y: 32, width: 100, height: 80, radius: 16}],
    {}, world, fixed);
  glass.draw([{x: 206, y: 53, width: 84, height: 38, radius: 19, press}],
    {}, world, scrolled, {clear: false, mesh: "compact"});
}
paint(0);
```

- `world` 是舞台的左、上、宽、高。`sceneFromStage` 是舞台到源图坐标的列主序 3×3 仿射矩阵。`<img>` 的源坐标使用 `naturalWidth` 和 `naturalHeight`。Canvas 与 ImageBitmap 按原始纹素计。`srcset` 的 2x 等密度无需再乘进矩阵。舞台和源图尺寸相同时可用 `undefined` 占位。接触点也用舞台坐标。
- `draw(shapes, prefs, world, sceneFromStage, options)` 的第五项只影响本批。默认 `{clear: true, mesh: "full"}`。旧的四参数调用保持原行为。上传背景后，`draw([])` 可单独清空，`clear: false` 配空数组会保留已有内容。
- 每个需要更新的帧从清空开始，在同一个回调里同步画完，后续批次传 `clear: false`。浏览器呈现后、重设画布宽高或恢复上下文时，不能依赖上一帧的绘图缓冲。背景静止时继续复用已上传的纹理。
- 后画的玻璃以透明度混合到已有结果上，光路只读取 `setBackdrop` 的底图。要让前一层参与后一层的折射，先在独立画布准备相应的源图。要融合轮廓，先合并几何。矩阵只改变取样位置，控件跨越两个滚动区域时，应先把它们合成完整底图。

诊断时用 `prefs.view="normals"` 看法线，用 `"rays"` 看位移方向。`"field"` 为[整面检查](field.md)提供单轮廓的 16 位位移长度和有效性标记，只适合独立清空的画布。合成多层时无法从最终颜色还原单层数据。

## 网格与缓存

| 每批的 mesh | 每边细分数 | 顶点数 | 顶点和索引合计 |
| --- | ---: | ---: | ---: |
| `"full"` | 640 | 410,881 | 约 6.27 MiB |
| `"compact"` | 192 | 37,249 | 约 0.57 MiB |

连续改变胶囊长宽比时，可显式启用 `createGlassRenderer(overlay, {dynamicCapsules:true, outlineCacheSize:8})`。它复用相邻长宽比的曲面求解，适合半圆端帽、长短边之比不超过 4 的动态胶囊。默认仍按精确几何求解。先看[适用范围和冷启动代价](motion-cost.md)。

两个网格按需分配，各保留一份。所有批次共享曲面求解器、光学方程和轮廓缓存。低密度网格会改变插值与高光，用于小控件前先在目标设备检查高 DPR、倾斜细边、孔洞、长按和运动时的闪烁。大面板或局部细节敏感时使用默认档。连续动画中固定同一网格，避免中途切换造成跳变。

`outlineCacheSize` 默认为 4，可在创建时指定 1 到 64 的整数。按宽高比、相对圆角或 SVG 路径区分几何。命中更新使用顺序，满时先释放最久未使用的几何纹理。一个解析形状占一张曲面纹理，一个自定义路径另占一张距离场纹理。容量按轮廓数量计算，各项占用的显存可能不同。宽高比和归一化圆角的缓存键使用 13 位有效数字，减少等比缩放时浮点尾差导致的重复建场。首次求解使用原始输入。逐帧取整后再缩放仍可能实际改变宽高比，应优先使用未取整的布局数据。

卸载时先停掉绘制回调，再调用 `glass.dispose()`。重复释放安全，之后调用 `draw` 或 `setBackdrop` 会抛错。宿主负责释放自有 ImageBitmap、视频和事件监听器。上下文丢失后保留可操作的原生控件，恢复时重新创建渲染器并上传背景。

## 本地验证

使用 Node.js 18.3 以上、Playwright 和已安装的 Chrome。在技能目录执行[验证脚本](../scripts/check_renderer.cjs)。页面离线运行，报告写入标准输出。第二条命令需要自行提供可信旧版 `renderer.js`，可用 `--channel msedge` 指定 Edge。

```sh
node scripts/check_renderer.cjs
node scripts/check_renderer.cjs --baseline ../previous/renderer.js --timing
```

脚本核对不同矩阵的分区合成、重叠次序、空批、最小容量、最近使用顺序、网格复用、初始化失败和释放。资源计数记录 WebGL 创建与删除调用，不能测量驱动何时归还显存。省略基线时只验证同版重放和默认参数。提供基线后，两版复用当前的光学和轮廓代码，仅比较渲染绑定层。

在 Chrome 158 和 Edge 159 无头模式、DPR 1、320 × 144 缓冲中，各自与改动前绑定层比较，6 组共 1,105,920 个 RGBA 字节均相同。使用 42 × 42 圆形、94 × 36 胶囊和 64 × 58 镂空轮廓，分别测常规与清透的静置、长按。两档任一覆盖度达到 128/255 的像素纳入统计。低密度档相对默认档的 RGB 通道绝对差均值为 0.81–1.14，P95 为 4–6，最大单通道差为 162，四组中最多 2 个像素跨过覆盖阈值。脚本以均值不超过 8 且覆盖分类变化低于 1% 检查这组样本，仍需目视检查局部差异。

`--timing` 用[异步 GPU 查询](../scripts/measure_webgl.js)在独立上下文绘制三个控件，按完整、低密度、低密度、完整顺序各预热 20 帧、采集 60 次。仅计背景已缓存的绘制成本。在上述 Chrome、ANGLE D3D11、RTX 5070 Ti Laptop 上，两次完整档 GPU P95 为 7.19 和 7.77 ms，低密度档为 7.91 和 6.69 ms。波动较大，无法据此保证提速。目标设备仍需单独测上传、合成与实际呈现。
