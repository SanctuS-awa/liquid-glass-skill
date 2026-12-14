# 视频上的玻璃

沿用[宿主示例](host.md)的四个脚本、按钮、透明覆盖画布和 `GlassHost.create`。把底图换成 `<video muted playsinline>`，视频与覆盖画布占满同一个定位容器。视频使用 `object-fit: cover`，`object-position` 与 `frame` 返回的 `position` 对齐。保留已有播放、暂停和字幕控制。仅在 `data-glass="ready"` 时显示画布，其他状态用 `visibility: hidden` 保留布局和基础按钮外观。

下面的函数独占一个宿主，支持在已有视频上挂载。玻璃本身静止时让 `frame` 返回 `animate: false`。每个新画面都要重新提交同一个视频元素，先标记底图已更新，再在本次回调内绘制。回调的第一个参数是毫秒时间戳，不能用以秒计的视频进度替代它。

```js
function bindGlassVideo(video, host) {
  const events = new AbortController();
  const {signal} = events;
  let pending = null;
  function stop() {
    if (pending !== null) video.cancelVideoFrameCallback(pending);
    pending = null;
  }
  function clear() {
    stop();
    host.setBackdrop(null);
  }
  function present(now) {
    pending = null;
    if (signal.aborted || document.hidden) return;
    if (video.error || video.seeking || video.readyState < video.HAVE_CURRENT_DATA ||
        !video.videoWidth || !video.videoHeight) {
      clear();
      return;
    }
    host.setBackdrop(video);
    host.renderNow(now);
    if (!signal.aborted && !video.paused && !video.ended && host.status !== 'fallback')
      pending = video.requestVideoFrameCallback(present);
  }
  function refresh() {
    stop();
    present(performance.now());
  }
  function dispose() {
    events.abort();
    stop();
    host.dispose();
  }
  if (typeof video.requestVideoFrameCallback === 'function') {
    for (const name of ['emptied', 'error', 'seeking'])
      video.addEventListener(name, clear, {signal});
    for (const name of ['loadeddata', 'resize', 'playing', 'pause', 'ended', 'seeked'])
      video.addEventListener(name, refresh, {signal});
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) stop();
      else refresh();
    }, {signal});
    refresh();
  } else {
    clear();
  }
  return {clear, dispose};
}
```

挂载后由视频事件驱动，控件移动时仍可调用 `host.invalidate()`。脚本主动跳转或换源前立即隐藏旧玻璃，避免等待异步媒体事件期间短暂保留上一张画面。

```js
const video = document.querySelector('video');
const binding = bindGlassVideo(video, host);
function seek(seconds) {
  if (!Number.isFinite(seconds) || !video.seekable.length ||
      video.currentTime === seconds) return;
  binding.clear();
  video.currentTime = seconds;
}
function replaceStream(stream) {
  if (video.srcObject === stream) return;
  binding.clear();
  video.srcObject = stream;
}
// 卸载时调用 binding.dispose()，视频和媒体资源仍由应用管理。
```

## 边界与恢复

- 挂载函数只管理玻璃层。应用仍负责处理 `play()` 被拒绝的情况、暂停视频、断开自己创建的流、停止其轨道以及撤销自己生成的对象 URL。切回文件地址前先清空 `srcObject`。仅使用应用有权读像素的来源。没有帧回调或无法上传时保留基础外观。
- 视频尺寸取 `videoWidth` 与 `videoHeight`。解码数据不足或跳转中时不上传。加载完成、暂停、尺寸变化或跳转结束会重新核对一次当前画面。播放与解码状态切换期间可能多次提交同一帧，静止后没有持续轮询。参见 [HTML 媒体就绪状态](https://html.spec.whatwg.org/multipage/media.html#ready-states) 和[跳转流程](https://html.spec.whatwg.org/multipage/media.html#seeking)。
- 上下文丢失后先隐藏玻璃。保留视频元素，后续帧照常提交给宿主。恢复时宿主会从该元素重新上传当前画面。销毁时取消帧回调和媒体监听，再释放渲染器。
- **回调与显示器呈现之间存在时差。** [视频帧回调规范草案](https://wicg.github.io/video-rvfc/) 说明回调可能晚一个刷新周期，繁忙时可能漏帧。若必须让可见底图和玻璃读取同一份静态像素，把视频帧先绘入展示用 Canvas，再在同一回调中将该 Canvas 传给宿主。源像素一致也不能证明显示器逐帧呈现或音画同步。

## 离线复测

在技能根目录使用已安装 Playwright 和相应浏览器的 Node 环境。脚本直接载入本文第一个 JavaScript 示例，不使用用户媒体、网络、摄像头或麦克风。

```sh
node scripts/check_video.cjs
node scripts/check_video.cjs --channel msedge
```

1. 用 [Canvas 轨道](https://www.w3.org/TR/mediacapture-fromelement/#html-canvas-element-media-capture-extensions) 的 `captureStream(0)` 和 `requestFrame()` 逐次提交带颜色标识和双向梯度的帧。测试暂停、继续、换源、同一轨道内改变尺寸、丢失期间换帧和恢复。暂停时只让控件重绘一次，断言不再上传视频。
2. 从浏览器编码的 [WebP](https://developers.google.com/speed/webp/docs/riff_container) 提取 VP8 关键帧，在内存中合成两秒无声 [WebM](https://www.webmproject.org/docs/container/)。停在 0.62、0.10、0.58 秒，再将 0.20 秒的请求立即覆盖为 1.22 秒。每段颜色保持半秒，检查目标区间内的画面及是否短暂画出旧帧。这里没有验证逐帧精确寻址、长视频索引或帧间编码。
3. 每次绘制立即读取 WebGL 像素。独立将当前解码画面绘入 Canvas，另建渲染器并由舞台尺寸计算裁切矩阵。两路共用材质和形状，透明度须一致，完全覆盖像素的 RGB 绝对差逐帧平均须小于 2，任一通道最大差不超过 12，范围 0 至 255。该对照检查视频取样与坐标，无法单独证明共同着色器的光学正确性。
4. 在直播暂停、文件暂停跳转完成及卸载后分别观察 16 个浏览器动画帧。`idle` 各项依次表示新增绘制、上传、视频回调次数，均应为零。若不支持 VP8 或上下文丢失扩展，报告会标出相应未测项。

Windows 无头 Chrome 158 与 Edge 159 实测均跑通 256 × 144、128 × 224、288 × 160、240 × 160 四种尺寸。两端均通过四次暂停跳转、上下文恢复和重复卸载，三段空闲观察均为零。测试范围限于合成内容和上述两个浏览器。
