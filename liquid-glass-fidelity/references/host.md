# 给现有网页加一层玻璃

[最小示例](../assets/webgl2/host.html)把原生按钮放在两个画布上面，点击切换底图，按住可看到按压。先在自己的页面完成语义控件和基础外观。应用能取得底图像素时再接入 [host.js](../assets/webgl2/host.js)。已有渲染循环或多纹理管线可以直接用[渲染器](renderer.md)。

## 固定照片和一个按钮

示例使用脚本目录中的相对路径。按顺序加载 `contour.js`、`optics.js`、`renderer.js` 和 `host.js`。页面位于其他目录时一起复制这四份文件及 MIT 许可。原图需已解码并允许用作纹理。离线使用可内嵌数据 URL，跨域图片需在设置 `src` 之前配置 `crossOrigin` 且服务器允许来源。

普通照片与响应式位图都可以直接传已解码的 `<img>`。SVG 插图先按下文转成固定尺寸画布。玻璃轮廓的 SVG 路径交给[预设模块](presets.md)处理。

```html
<div class="scene">
  <img id="photo" alt="海边" src="coast.webp">
  <canvas id="overlay" aria-hidden="true"></canvas>
  <button id="play" type="button">播放</button>
</div>
<style>
.scene { position: relative; display: grid; place-items: center; height: 52vh; }
.scene img, #overlay { position: absolute; inset: 0; width: 100%; height: 100%; }
.scene img { object-fit: cover; object-position: 65% 50%; }
#overlay { pointer-events: none; visibility: hidden; }
#overlay[data-glass="ready"] { visibility: visible; }
#play { position: relative; background: #102d43; color: white;
        border: 0; border-radius: 99px; padding: 15px 36px; }
#overlay[data-glass="ready"] + #play { background: #04132180; }
</style>
```

```js
const image = document.querySelector('#photo');
const button = document.querySelector('#play');
const host = GlassHost.create(document.querySelector('#overlay'), {
  frame({left, top}) {
    const box = button.getBoundingClientRect();
    const shape = {
      x:box.left-left, y:box.top-top,
      width:box.width, height:box.height, radius:box.height/2
    };
    return {position:[.65,.5], passes:[{shapes:[shape], prefs:{variant:'clear'}}]};
  }
});
const size = new ResizeObserver(host.invalidate);
size.observe(button);
image.decode().then(() => host.setBackdrop(image)).catch(() => host.setBackdrop(null));
// 应用卸载时依次调用 size.disconnect()、host.dispose()。
```

这里保留宿主原有按钮逻辑。需要按下反馈时，用活动指针与键盘驱动 `press`，在事件里调用 `host.invalidate()`。帧回调返回 `animate:true` 时继续绘制，弹簧稳定后恢复 `false`。参见[带按压的完整页面](../assets/webgl2/host.html)及[取消与恢复](motion.md)。语义操作、数值提交和计时应独立于帧回调，系统可能选择基础外观。

## 响应式位图和 SVG 插图

`srcset`、`sizes` 和 `<picture>` 可能让自然尺寸小于实际像素尺寸。例如 960 × 600 的 PNG 标成 `2x`，自然尺寸为 480 × 300。适配器仍按自然尺寸计算 CSS 裁切。渲染器直接上传完整位图，散射和测光按实际纹素计算。换回同为 480 × 300 的 Canvas 时会重新分配纹理。

浏览器重新选图后应再次调用 `setBackdrop`。可将上面一次性的 `image.decode()` 那一行替换为下段。卸载时先调用 `selection.abort()`。只有位置变化时调用 `invalidate()`，避免在滚动中反复上传照片。

```js
const selection = new AbortController();
const {signal} = selection;
function refresh() {
  host.setBackdrop(image.naturalWidth && image.naturalHeight ? image : null);
}
image.addEventListener('load', refresh, {signal});
image.addEventListener('error', () => host.setBackdrop(null), {signal});
if (image.complete) refresh();
```

自定义 `matrix` 时，传入 `<img>` 就按 `naturalWidth, naturalHeight` 建矩阵，传入 Canvas 或 ImageBitmap 就用其像素宽高。不要再乘图片密度或屏幕 DPR。若要固定某次选择的像素，可以先用 `await createImageBitmap(image)` 保存快照，换图或销毁后由宿主关闭旧位图。

直接上传 CSS 缩放的 SVG 元素时，浏览器可能按布局尺寸栅格化。需要稳定的几何与细节时，给 SVG 根元素指定宽高与 `viewBox`，解码后按同一宽高绘制。例如一幅 640 × 400 的插图可以这样接入。

```js
await image.decode();
const raster = document.createElement('canvas');
raster.width = 640;
raster.height = 400;
raster.getContext('2d').drawImage(image, 0, 0, raster.width, raster.height);
host.setBackdrop(raster);
```

## 连续变化的场景

若应用已有动画时钟，用同一回调先画当前底图，再把玻璃叠上去。`renderNow(time)` 会合并待执行的绘制并立即提交。`time` 为本次动画帧时间戳，单位毫秒。静态图或只移动控件时用 `invalidate()` 即可。

```js
function present(time) {
  drawLandscape(background, time);   // 由应用更新背景画布
  host.setBackdrop(background);
  host.renderNow(time);
}
requestAnimationFrame(present);
```

只有新画面到达时才驱动下一帧。视频可从 `requestVideoFrameCallback` 唤醒，传入回调的第一个参数。不要在 `frame` 内更新底图。此时本轮像素已上传，该回调只计算形状和材质。轮廓变化和底图变化都由外部时钟驱动时，返回 `animate:false` 即可。

## 何时更新

| 场景 | 调用 |
| --- | --- |
| 照片解码完成、视频取得新帧、原始 Canvas 画完 | `host.setBackdrop(source)`。同一 Canvas 更新后也要传一次。下次绘制只上传最新帧。传 `null` 隐藏并暂停。 |
| 位置、滚动、光向、按压或物体发生变化 | `host.invalidate()`。同一帧的通知会合并，不重传底图。CSS 过渡期间需跟随每个呈现帧更新。 |
| 透明画布本身改变布局尺寸或 DPR | 适配器自动处理。若其他元素只改变了位置，宿主仍需发起更新。 |
| 显卡恢复 | 自动重建并重新上传当前来源。不能提前关闭仍在使用的 ImageBitmap。 |
| 纹理上传失败或输入无效 | 读 `onStatus(state, error)`，修复后传入新来源或调用 `host.retry()`。 |
| 元素卸载 | `host.dispose()` 释放程序、纹理、帧和监听。外部观察器及来源资源由宿主释放。 |

`frame` 接收画布在视口中的 `left, top, width, height`，单位为 CSS 像素。`time` 是帧时间戳（毫秒），`dt` 是相邻连续动画帧的秒数，首帧和空闲唤醒时为零。`reducedMotion` 为真时直接取终态。`dpr` 受 `maxDpr` 限制，默认上限 2。默认缓存 8 个轮廓，可通过 `outlineCacheSize` 更改。返回空 `passes:[]` 时清理旧玻璃。

`position:[x,y]` 对应底图 `object-position` 的百分比，默认居中。`GlassHost.cover(sw,sh,w,h,x,y)` 返回舞台到源图的列主序矩阵。源图尺寸遵循上面的来源约定，舞台尺寸使用 CSS 像素。先取 `s=min(sw/w,sh/h)`，再将点 `(u,v)` 映射到 `(u*s+(sw-w*s)*x, v*s+(sh-h*s)*y)`。每批都可以指定自己的 `matrix` 和 `mesh`，参见[多批次规则](renderer.md)。所有批次读取同一个背景。玻璃互相遮挡时按数组顺序合成。操作文字、图标和焦点圈放在上层。

画布使用独立的 WebGL 2 上下文，CSS 宽高应来自外部布局，去掉边框与内边距。默认定位适合平移与等比正缩放。仅靠 `getBoundingClientRect()` 无法还原旋转、倾斜、镜像或透视。对拼接、渐变、滚动或多图交叠，先把要折射的内容画到同帧背景，再把该画布交给适配器。传一张照片无法捕获其上方的任意 DOM。

舞台经过不同的横纵正缩放时，浏览器在变换前按布局框裁图。设 `w0, h0` 是 ResizeObserver 的 `contentRect` 宽高，`width, height` 是 `frame` 收到的变换后尺寸。在该批传入以下 `matrix` 可对齐底图。它只改取样坐标，无法把圆角变成椭圆角。需要精确匹配控件轮廓时宜保持等比。

```js
const matrix = GlassHost.cover(image.naturalWidth, image.naturalHeight, w0, h0, .65, .5);
matrix[0] *= w0 / width;
matrix[4] *= h0 / height;
```

静止页面依赖浏览器派发尺寸和分辨率变化通知。若自动化工具只改设备像素比，未发出任何通知，模拟后主动调用一次 `host.invalidate()`。

只有 `data-glass="ready"` 时才显示画布。其余状态包括 `waiting`（等待来源）、`solid`（减少透明度、高对比度或强制颜色）、`fallback`（初始化、上传或帧回调失败）、`lost` 和 `disposed`。基础样式始终由应用提供。`visibility:hidden` 可保留画布尺寸。用 `display:none` 隐藏等待中的画布会让首帧拿不到宽高。

运行 `node scripts/check_host.cjs` 可验证定位、空闲、按压、换图、错误恢复、上下文丢失和禁用 WebGL 后的按钮。需要 Playwright 和本机 Chrome，传 `--channel msedge` 可测 Edge。

运行 [`node scripts/check_images.cjs`](../scripts/check_images.cjs) 以 DPR 2 读回玻璃的 RGBA。对照同图 1 倍和 2 倍、同名义尺寸的 Canvas、ImageBitmap、测光、高散射与固定尺寸 SVG，覆盖度至少一半的区域要求逐字节相同。1.5 倍图宽高分别取整，用含斜切的等效 UV 变换对照，允许平均每通道 0.1 个码值的浮点误差。该检查不覆盖跨域授权、所有图片解码器或浏览器选图时序。
