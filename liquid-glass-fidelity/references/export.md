# 把预设带到自己的 Web 项目

在[自由实验页](../assets/webgl2/lab.html)点「保存预设」，保留下载的 `Glass-preset.json`。在技能目录用 Node.js 18.3 或更高版本运行[导出脚本](../scripts/export_web.cjs)。导出只用 Node 内置模块。

```sh
node scripts/export_web.cjs --out ./glass-web
```

打开 `glass-web/index.html`，在「导入预设」选择 JSON，点「切换底图」检查折射。双击示例使用传统脚本，允许在本地文件环境中运行。预设包含轮廓、材质和固定按压状态，壁纸仍由宿主提供。导入失败时保留当前预设。参见[预设格式与隐私](presets.md)。

**输出保护。** 路径相对于当前工作目录，父目录需存在。工具只新建目标目录，各文件独占创建。目标是已有文件或目录时直接失败，空目录也会拒绝。磁盘写入中断时可能留有部分文件。检查该目录后用新名称重试。

| 产物 | 用法 |
| --- | --- |
| `liquid-glass.mjs` | 浏览器 ES 模块。具名导出，无默认导出，不写入全局 API。 |
| `liquid-glass.d.mts` | ES 模块的 TypeScript 声明。与 `.mjs` 同名并放在同一目录。 |
| `liquid-glass.js` | 传统脚本，在 `globalThis.LiquidGlassFidelity` 下提供同名接口。遇到已有同名属性时抛错，保留原值。 |
| `LICENSE` | 随包 MIT 授权。分发时保留许可与版权声明。两个脚本的文件头也包含许可。 |
| `index.html`、`example.css`、`example.js` | 离线预览。与传统脚本放在同一目录。 |

## 接入项目

正常项目只选一种入口。模块方式把 `liquid-glass.mjs` 与 `app.js` 放在同一目录，在页面中加载 `<script type="module" src="./app.js"></script>`。使用项目开发服务器或构建工具，确保模块以 JavaScript MIME 类型提供。浏览器可能阻止 `file://` 下的模块导入。

例如已有一张画好底图的 `#paper` 画布和一张透明、无边框、大小相同的 `#overlay` 画布。两者在页面中的位置和裁切需一致。`#preset` 是原生文件输入框，`#notice` 是预留的文本输出位置。在 `app.js` 写入以下代码。

```js
import { GlassHost, GlassPreset } from "./liquid-glass.mjs";

const paper = document.querySelector("#paper");
const input = document.querySelector("#preset");
const notice = document.querySelector("#notice");
let preset;
const host = GlassHost.create(document.querySelector("#overlay"), {
  frame({ width, height }) {
    return { passes: preset ? [preset.frame(width, height)] : [] };
  }
});
host.setBackdrop(paper);

async function load() {
  const file = input.files[0];
  if (!file) return;
  input.disabled = true;
  try {
    preset = await GlassPreset.read(file);
    host.invalidate();
    notice.textContent = "预设已应用";
  } catch (error) {
    notice.textContent = error.message;
  } finally {
    input.value = "";
    input.disabled = false;
  }
}
input.addEventListener("change", load);

export function unmount() {
  input.removeEventListener("change", load);
  host.dispose();
}
```

若已有 JSON 字符串，可用 `GlassPreset.parse(text)` 初始化。组件卸载时调用 `unmount()`。重画底图后即便复用同一个 Canvas，仍需再次调用 `host.setBackdrop(paper)`。仅改变材质或姿态时调用 `host.invalidate()`。参考[宿主适配、尺寸与降级](host.md)设置遮罩、状态和清晰前景，使用已解码且允许作为纹理的底图。

传统页面按顺序加载两个外部脚本。

```html
<script defer src="./liquid-glass.js"></script>
<script defer src="./app.js"></script>
```

在普通 `app.js` 中，把导入行换成 `const { GlassHost, GlassPreset } = globalThis.LiquidGlassFidelity;`，删除 `unmount` 前的 `export`。可把应用代码放进立即执行函数，避免宿主已有同名变量。生成的 `example.js` 展示了完整用法。

## TypeScript 项目

把 `liquid-glass.mjs` 和 `liquid-glass.d.mts` 一起放进项目。应用代码导入 `.mjs`，无需把声明文件当作脚本加载。以下示例使用 DOM 类型库、NodeNext 模块解析和 `.mts` 源文件。

```ts
import { GlassHost, GlassPreset, type Backdrop, type Host } from "./liquid-glass.mjs";

export function preview(canvas: HTMLCanvasElement, image: Backdrop, json: string): Host {
  const preset = GlassPreset.parse(json);
  const host = GlassHost.create(canvas, {
    frame({ width, height }) {
      return { passes: [preset.frame(width, height)] };
    }
  });
  host.setBackdrop(image);
  return host;
}
```

`Backdrop` 接受图像、视频、Canvas、OffscreenCanvas、ImageBitmap 或 ImageData。宿主可用 `setBackdrop(null)` 回到等待状态，底层渲染器需要实际图像。`frame` 必须同步返回，`time` 用毫秒，`dt` 用秒。`preset.data` 只读，`preset.frame()` 产生的新形状可以逐帧调整。结束使用时调用返回对象的 `dispose()`。

类型检查能发现参数结构和枚举错误。数值范围、矩阵实际长度、SVG 语法、图片解码与跨域权限仍需运行时验证。声明只适用于 ES 模块，未向宿主添加全局类型。

## 入口与边界

两个入口从同一份内存源码生成。导出器按以下顺序读取共享文件，只把库 API 的 `window.名称` 改为模块或闭包内的局部绑定。保留原生 Window、CSS 检测和事件监听。发布新引擎时重新导出，避免项目内两种入口版本错开。

| 接口 | 用途 |
| --- | --- |
| `GlassContour`、`GlassOptics`、`createGlassRenderer` | 轮廓、公共光学定义和[低层渲染器](renderer.md) |
| `GlassContact`、`GlassMotion` | 触点采样和[运动状态更新](motion.md) |
| `fitGlassPath`、`GlassPreset` | SVG 路径适配、JSON 校验与逐帧几何 |
| `GlassHost` | 底图上传、按需绘制、尺寸变化与释放 |

产物不含实验页 UI、壁纸库、网页存储或验收脚本。渲染仍需浏览器 DOM 和 WebGL 2。示例的 CSP 只允许同源脚本与样式，无内联代码、动态求值或外部请求。接入自己的页面时按实际媒体来源配置策略。

## 离线验证

本机需安装 Playwright 与对应浏览器。在技能目录运行[导出回归](../scripts/check_export.cjs)。

```sh
node scripts/check_export.cjs
node scripts/check_export.cjs --channel msedge
```

测试在系统临时目录创建独立子目录，核对许可、一致性与重复输出保护。真实打开双击版，在 390 × 844 视口检查预设、坏文件保留和换图。模块测试由 Playwright 在离线上下文中直接响应同源请求，不启动服务器。对两种导出设置会拒绝读写旧全局 API 的守卫，禁用 `ResizeObserver` 测试事件回退，验证传统入口重复加载时原命名空间不变。结束时核对文件身份，仅移除本次生成的文件和空目录。

本机 Chrome 158 与 Edge 159 的原始脚本、模块和传统入口在同一份旋转、偏心按压、带孔的预设下得到相同的 128 × 96 RGBA 缓冲，完全覆盖 3720 像素。适配器状态依次为 `waiting`、`ready`、`disposed`。比较基于同一浏览器同次运行的原始脚本，不要求不同图形后端给出固定摘要。部署后的服务器策略、真实图片跨域许可和应用生命周期仍需在目标页面验证。

**可选的类型检查。** [check_types.cjs](../scripts/check_types.cjs) 优先解析项目已有的 TypeScript，也可显式指定本机编译器的 JavaScript 入口。导出和普通浏览器回归均无需 TypeScript。

```sh
node scripts/check_types.cjs
node scripts/check_types.cjs --tsc ./node_modules/typescript/lib/tsc.js
```

脚本在独立临时目录中以 `tsc --noEmit` 严格编译，比较实际模块和声明的八个值导出，另用 18 个 `@ts-expect-error` 检查错误调用会被拒绝。TypeScript 6.0.3 下已通过。曾在临时副本中把 `Backdrop` 放宽到允许字符串，编译器随即报告 TS2578，检出失效的反例。
