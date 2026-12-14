# 保存玻璃预设，交给另一个页面使用

打开[自由实验页](../assets/webgl2/lab.html)，调整轮廓、尺寸和材质。要保留偏心按压，先点「保持按压」或按 P，再点玻璃上的目标位置。触点会跟随轮廓移动和旋转。

1. 在「玻璃预设」中点「保存预设」，浏览器会下载 `Glass-preset.json`。
2. 在另一页面或另一台设备打开实验页，选好壁纸，点「导入预设」。确认玻璃位置和触点。导入保留当前壁纸、缩放与平移，切回玻璃视图。失败时页面显示原因并保留原设置。
3. 若要检查换图效果，点「记录基准」，只换壁纸，再点「核对当前」。换图会重置取景，非默认缩放或平移需先恢复到原值。导入不会删除基准，旧结果会标为上次记录。改变窗口尺寸或图形上下文后应重新记录基准。

**分享前先检查轮廓。** 玻璃预设可能包含手绘或 SVG 路径的完整 `d` 值，接收人可据此重建轮廓。只想给出测试证据时，选择「换图核验」中的「导出核验报告」。[核验报告](acceptance.md)保存诊断摘要和测量条件，轮廓路径只留 SHA-256，不能作为预设导入。

两份 JSON 都不包含原图和本地文件名。预设也不含壁纸标识、取景、外部链接、脚本、浏览器偏好或诊断值。保存与导入在本机完成，无需网络或网页存储。临时按键、活动拖动、弹簧过渡、法线和位移视图不参与保存。预设重放静置或固定按压的终态。

## 第 1 版示例

将以下内容保存为 UTF-8 JSON，即可导入一个旋转 30° 的凹面镂空轮廓。

```json
{
  "format": "liquid-glass-fidelity",
  "version": 1,
  "shape": {
    "id": "custom",
    "path": "M10 50H990V930H780V615H530V930H10Z M110 165H310V365H110Z",
    "x": 0.52,
    "y": 0.5,
    "width": 82,
    "height": 59,
    "rounding": 0,
    "rotation": 30,
    "expansion": 1.55
  },
  "material": {
    "variant": "clear",
    "ior": 1.61,
    "strength": 1.26,
    "thickness": 0.52,
    "sag": 0.135,
    "roughness": 0.031,
    "lightAngle": 129
  },
  "interaction": {
    "enabled": true,
    "pin": {"x": 0.54, "y": 0.36}
  },
  "refraction": true
}
```

所有字段必填，拒绝额外或重复字段、字符串代替数字、非有限数值和未知版本。文件最大 64 KiB。下表范围均包含端点。

| 字段 | 单位与限制 |
| --- | --- |
| `shape.id` 与 `path` | `box`、`circle`、`pill` 使用 `null` 路径和圆角矩形几何。内置路径有 `diamond`、`star`、`heart`、`flower`、`ring`、`blob`、`clover`，实验页会核对其路径是否与内置定义一致。编辑路径后改用 `custom`。 |
| `shape.path` | 路径为 1000 × 1000 设计坐标内的 SVG `d` 字符串，按奇偶规则填充，保留原有留白。最多 48 KiB ASCII，各数值参数绝对值不超过 100000。须能通过浏览器的 CSS 路径语法检查及[几何栅格化](../assets/webgl2/contour.js)。不支持路径校验的浏览器会拒绝路径型预设。 |
| `shape.x, y` | 玻璃设计框中心距舞台左、上边的比例，各 0–1。 |
| `shape.width, height` | 舞台短边的百分比。内置轮廓为整数 4–160，`custom` 为 0.125–1000，保留手绘小数和宽幅画布的超宽轮廓。 |
| `shape.rounding` | 圆角半径占设计框短边的百分比，整数 0–50。路径轮廓为 0。 |
| `shape.rotation, expansion` | 顺时针旋转 −180° 到 180°，取整数。展开倍率 1–6，步长 0.001。 |
| `material.variant, ior, strength` | `regular` 或 `clear`。折射率 1–2、强度 0–2，步长均为 0.01。 |
| `material.thickness, sag` | 厚度 0.20–0.80，步长 0.01。拱高从 0 到当前厚度，步长 0.005。含义见[材质方程](material.md)。 |
| `material.roughness, lightAngle` | 粗糙度 0–0.40，步长 0.001。光向 0°–360°，取整数。 |
| `interaction.enabled, pin` | 交互开关为布尔值。固定触点的 `x, y` 是未旋转设计框中的横纵比例，各 0–1。未固定时为 `null`，关闭交互时也必须为 `null`。 |
| `refraction` | 布尔值。关闭时渲染强度为零，保留材质中原设的强度供再次开启。 |

## 在自己的网页里复用

先按[网页接入说明](host.md)准备底图、透明叠层和原生控件。按顺序引入 `contour.js`、`optics.js`、`renderer.js`、`host.js` 及 [preset.js](../assets/webgl2/preset.js)。下面的例子假设已有 PNG 或 JPEG 图片 `#photo`、画布 `#overlay`、文件选择框 `#presetFile` 和状态文字 `#status`。底图按居中覆盖显示。

```js
const status = document.querySelector('#status');
const photo = document.querySelector('#photo');
let current, ticket = 0;
const host = GlassHost.create(document.querySelector('#overlay'), {
  frame({width, height}) {
    return {passes: current ? [current.frame(width, height)] : []};
  }
});
photo.decode().then(() => host.setBackdrop(photo))
  .catch(() => { status.textContent = '壁纸不可用'; });
document.querySelector('#presetFile').onchange = async event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  const request = ++ticket;
  try {
    const next = await GlassPreset.read(file);
    if (request !== ticket) return;
    current = next;
    host.invalidate();
    status.textContent = '玻璃预设已更新';
  } catch (error) {
    if (request === ticket) status.textContent = error.message;
  }
};
// 页面卸载时调用 host.dispose()。
```

若用 SVG 作**底图**，建议将解码后的图片按 `naturalWidth` 和 `naturalHeight` 先画入同尺寸的二维画布，再把画布传给 `host.setBackdrop`。在 Chrome 158 中，直接上传经 CSS 缩小的 SVG 图片元素曾出现局部黑块。实验页已先合成底图。预设中用来定义**玻璃轮廓**的 SVG 路径不需要此转换。

已有 JSON 文本可直接调用 `GlassPreset.parse(text)`。返回对象的 `data` 是只读设置，`frame(width, height)` 接收正数 CSS 像素尺寸，返回一组新的 `{shapes, prefs}`。每次只在读入时验证文件，布局变化时重新调用 `frame`。已有渲染循环可把形状、材质和舞台到纹理的变换直接传给[渲染器](renderer.md)。需要实时拖动时，使用宿主的指针、键盘与无障碍策略更新这一帧的形状。

在不同画幅上，中心和尺寸按比例重算。最终画面还取决于底图、取景、像素密度、图形后端和系统偏好。跨设备交接时先看几何和操作是否符合预期，再在各自设备上单独核验。

## 离线回归

在技能根目录运行 `node scripts/check_preset.cjs`。需预先安装 Playwright 和本机 Chrome，Edge 可加 `--channel msedge`。用 `--out 新目录` 保存示例预设、核验结果和截图。[测试脚本](../scripts/check_preset.cjs)覆盖文件往返、非法输入、手绘与孔洞、固定触点、另一画布的成像、换图核验及触摸模拟。运行 `node scripts/check_lab.cjs` 复测实验页其他行为。
