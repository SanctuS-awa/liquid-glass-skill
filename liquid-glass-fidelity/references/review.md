# 在本地查看逐帧对照

[测量脚本](../scripts/compare_frames.py)负责配准检查和统计，[阅览脚本](../scripts/review_frames.py)把结果组织成可离线交互的 HTML。两张屏幕截图可以有不同尺寸与整数偏移。生成后能拖动分界线、只看一侧、切到差异图或放大已登记的轮廓。适合检查误差来自几何、背景、时刻还是成像。

## 用自己的截图复测

以下命令从技能目录运行。`shots/manifest.json` 按[独立逐帧量测](acceptance.md#5-独立逐帧量测)准备。报告可放在任意目录，用 `--images` 指定允许读取的 PNG 所在的公共目录。生成网页只依赖 Python 标准库。

```sh
python -B scripts/compare_frames.py shots/manifest.json --out shots/current.json
python -B scripts/review_frames.py shots/current.json --out shots/review.html
```

用 Chrome 或 Edge 打开 `shots/review.html`。报告中若记录的是相对路径，默认相对报告目录查找。绝对路径必须位于指定图片目录内。HTML 通过相对路径引用图片，输出文件和图片应位于同一卷。输出使用新的文件名，保留原图及相对目录结构。移动或替换图片后应重新测量和生成页面。网页不回写统计，不上传数据。

在修改实现之前，先保留旧版截图和 JSON。新旧两轮各有一份清单、报告和图片目录时，可同时查看两个版本。

```sh
python -B scripts/review_frames.py shots/new/report.json --baseline shots/old/report.json --out shots/compare.html
```

## 加入无玻璃对照

固定时刻、背景、前景和裁切，只关闭待测玻璃，逐帧另存 PNG。复制 `shots/manifest.json` 为同目录的 `clean-manifest.json`，只把各帧的 `candidate` 换成对应的无玻璃 PNG。`reference` 仍指向原参考图。先独立量测，再用 `--clean` 传入这份 JSON 报告。

```sh
python -B scripts/compare_frames.py shots/clean-manifest.json --out shots/clean.json
python -B scripts/review_frames.py shots/current.json --clean shots/clean.json --out shots/with-clean.html
```

可同时传入 `--baseline` 和 `--clean`。当前、上一版、无玻璃三组 PNG 默认分别从各自报告目录查找，也可分别用 `--images`、`--old-images`、`--clean-images` 指定根目录。每个根目录都应包含对应报告引用的参考图和候选图。当前量测脚本写入绝对路径，指定根目录不会改写这些路径。

脚本按帧 ID 配对，允许报告顺序不同，缺帧、多帧、重复 ID 或配准条件不一致时拒绝生成。旧报告仍可在当前帧内嵌完整的 `cleanComparison` 帧对象，图片沿用当前报告的根目录。已有内嵌对象时不能再传 `--clean`。脚本不会改写原报告，也无法判断拍摄时是否真的关闭了玻璃。

## 读图和复核

- **对照对象。** 默认左边参考图、右边当前版本。选择器也能比较参考与上一版、上一版与当前版、参考与无玻璃、无玻璃与当前版。表格所有列均以同一个参考为基准。即使选中「无玻璃 / 当前」，表格仍展示各自相对参考图的误差。
- **配准。** 参考像素 `(x,y)` 对应候选像素 `(x+dx,y+dy)`。页面仅绘制两者重叠部分。配准标记汇总当前帧各候选图的锚点结果。没有锚点阈值时保留「未独立验证」。锚点失败时先检查背景、时刻和裁切。
- **分区。** 几何遮罩来自报告的 `rect` 和 `outerBandsPx`。已登记圆角矩形的样本可勾选「聚焦轮廓」与「标出边界」。仅有自定义遮罩时这两个选项停用。星号表示区域未完整覆盖。RGB 平均绝对差越低，表示该分区的像素越相近。无法单独证明光路、材质机制或主观感知相同。
- **差异图。** 浏览器按显示尺寸进行差值混合，适合定位局部偏差。量测数值来自报告中按原像素和颜色配置计算的结果。页面缩放、裁切和混合不参与打分。
- **复核文件。** 生成时校验 PNG 签名、尺寸和 SHA-256。对照多轮时需要同一组帧 ID、时刻、序列、参考图、几何、有效分区、偏移、锚点阈值和 SSIM 窗口。不同文件名可以描述同一个二值遮罩，面积相同的遮罩也可能覆盖不同像素。阅览脚本比对报告中的遮罩摘要，不重新读取遮罩。含外部遮罩的旧报告若缺少有效的 `maskSHA256`，先用当前脚本重新测量各组。

`node scripts/check_review.cjs` 可使用合成样本检查坐标偏移、报告校验、切换与窄屏。需要本机 Python、Node.js、Playwright 和 Chrome。可追加 `--channel msedge`。
