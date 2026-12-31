# Reddit Matrix

在网页中以瀑布流形式浏览 Reddit 图片版块（subreddit）。支持桌面和手机浏览器，构建产物为静态网页。

---

## 产品与开发

开发前读 [AGENTS.md](AGENTS.md)。用户操作见[交互约定](docs/UX.md)，控件外观见[设计规范](docs/DESIGN.md)，历史取舍见[决策记录](docs/DECISIONS.md)。交付时按[验收场景](docs/ACCEPTANCE.md)选择路径，按[测量方法与基线](docs/BASELINE.md)比较性能。列表来源与脚本维护见 [Surge 说明](docs/SURGE.md)。

运行 `pnpm run review` 执行完整自动检查，结果在 `reports/review.md`。每周审查的 Agent 指令、复测和报告要求见[审查流程](docs/ACCEPTANCE.md#完整审查)。

## 目录

- [功能特性](#功能特性) · [图片缩放](#图片缩放) · [视频灯箱](#视频灯箱) · [快捷键](#快捷键)
- [技术栈](#技术栈)
- [本地开发](#本地开发) · [检查与测试](#检查与测试) · [网页构建](#网页构建)
- [部署到 GitHub Pages](#部署到-github-pages)

## 功能特性

在首页输入版块名或粘贴 Reddit 版块、帖子链接，筛选「最近」和「发现」。进入版块后点卡片打开灯箱，上下换帖，左右看同一图集。关闭灯箱后回到刚看的卡片。返回首页仍保留筛选词。

| 操作 | 说明 |
| --- | --- |
| 最近浏览 | 成功读到帖子的版块移到最前。普通列表里第一张能显示的图用作封面。删除记录后可撤销 |
| 排序与搜索 | 可选 Best、Hot、New、Top、Rising，切换时重新加载。浏览器按版块记住[排序偏好](docs/ARCHITECTURE.md#排序和历史匹配)。Top 可选现在、今天、本周、本月、今年或全部。版块内搜索支持模糊匹配本地搜索历史，搜索时隐藏时间范围 |
| 瀑布流 | 网格自适应列数，按滚动位置挂载和卸载卡片，图片使用原图。网格不提供多选复制。顶栏的布局按钮或「外观与浏览 → 瀑布流列数」可选自动、单列、双列，切列不改变图集偏好 |
| 图集 | 默认显示封面与张数，重开时从标记的「续看」位置继续。点首页齿轮，在「外观与浏览 → 图集展示」选「展开图集」。浏览器会记住选择。关闭灯箱时，折叠模式回到封面，展开模式回到当前图片 |
| 选图与回看 | 在图片灯箱点「图集」序号速览这一组，点帖子序号回看本次列表最近显示的 40 张不同图片。回看后点「回到第 … 帖」或「回到第 … 张」接着看，也可以直接关图回到当前卡片 |
| 浏览与返回 | 触屏用滑动，单图或图集首张右滑返回。桌面可用滚轮换帖或点导航箭头，触屏隐藏箭头。同一列表内记住每个图集上次看的图片 |
| 查看与分享 | 灯箱底部显示标题、作者、点赞、评论、时间和帖子序号。视频的这些信息在进度条上方。「更多」菜单可打开原帖。支持系统分享的触屏设备显示「分享」，其他设备显示「复制链接」 |
| 继续加载 | 接近网格底部或进入灯箱最后 3 帖时自动翻页，一次只请求一页，去重后追加。灯箱只在最后一帖等待下一页时显示底部转圈。图集内换图不触发请求 |
| 右下角工具 | 从上到下是相关版块、刷新、跳跃。刷新时保留旧列表，成功后回到顶部。跳跃只到已加载列表的底部或顶部，到达后自动换向，不请求下一页。若出现「返回原位」，可在提示消失前回到跳跃前的位置 |
| [换帖测量](docs/UX.md#换帖测量) | 点版块顶部的波形按钮，在面板中开启测量，波形旁会出现强调色圆点。灯箱简报显示图片可用或视频首帧耗时，点开看详情。版块和灯箱都能查看、筛选和复制报告。开关仅当前标签页有效，也可用 `?debug=1` 开启 |
| 外观与快捷方式 | 配色可跟随系统或固定为深色、浅色。支持调节玻璃厚度和强调色。可通过浏览器添加到主屏幕，保留 Web App Manifest 和站点图标 |

### 图片缩放

- **长图** 适合纵向阅读的图片会显示「适宽阅读」。点按后从顶部开始读，旋转手机会尽量保留当前段落。缩回全图后可继续上下换帖。
- **原图导航** 放大后，点右下角的全图小窗或位置条可移动视野。方向键移动半个视野，Home 和 End 移到两端，回车居中。显示倍率以适屏为基准，1:1 表示原始像素比例。
- **图片背景** 在「外观与浏览」选择黑、深灰、浅灰、白或棋盘格。棋盘格用于识别图片透明区域。详见[阅读规格与验收边界](docs/READING.md)。
- **看原始像素** 点右上角「1:1」，一个原图像素对应一个屏幕物理像素。放大镜以视野中心为准，首次放大到适屏的 2.5 倍，以后每次放大到当前的 2 倍，最多到 1:1。到达后点减号返回全图。
- **触屏** 轻点显示或隐藏工具栏。双击在触点放大，通常到适屏的 2.5 倍，再双击返回。也可双指缩放，或轻点后第二次按住，下拖放大、上拖缩小。放大后拖动画面平移。
- **桌面** 点击图片放大，滚动或拖动平移，再次点击缩小。

### 视频灯箱

网格里的视频封面带有播放标记。灯箱直接播放 MP4、WebM 直链和 Redgifs 解析出的视频文件，共用底部进度条。查询失败、视频不可用和重试见[视频与输入焦点](docs/UX.md#a6-视频与输入焦点)。

- **播放与定位** 手机上轻点画面播放或暂停，点留白切换工具栏。工具栏隐藏时，先点一下恢复。按住进度条左右拖动，画面随之更新。手指上移后横拖可以精调，松手跳到所选位置。
- **临时加速** 手机底部播放栏、桌面宽屏右上角可选 0.5× 至 2×。播放时长按画面或留白约 0.28 秒临时使用 2×，顶部居中显示圆形倍率提示。松手恢复原速。
- **锁定倍速** 加速时下滑，圆环随距离填充。填满后松手锁定 2×，提前松手或滑回再松手则恢复原速。锁定提示展开显示锁图标，约 0.8 秒后淡出。换帖或经过图片会保留倍速。锁定后再长按直接回到 1×，点播放栏的「2×」恢复锁定前的速度。关闭灯箱后回到 1×。
- **清屏** 点双斜箭头隐藏标题、工具栏和进度条，画面比例和播放状态保持不变。轻点画面或切换内容即可恢复。
- **声音** 点扬声器开关声音。有声自动播放被拒时，先尝试用已获开声许可的播放器续播。没有可用的后备或仍被拒时，仅当前视频尝试静音播放。静音也被拒时可用「点按播放」。下一条仍沿用你的声音选择。

### 快捷键

| 位置 | 按键 | 操作 |
| --- | --- | --- |
| 首页或版块网格 | `/` | 聚焦首页筛选框或打开版块内搜索 |
| 排序栏 | `←` `→` `Home` `End`，再按 `Enter` 或空格 | 先移动焦点，再确认排序。时间范围随方向键直接选择 |
| 灯箱未放大时 | `↑` `↓`，`←` `→` | 上下换帖，左右在图集内换图 |
| 灯箱 | `C` | 复制当前媒体链接 |
| 灯箱 | `O` | 在新标签页打开 Reddit 原帖 |
| 图片 | `Z` | 与放大镜相同，逐级放大，到 1:1 后返回全图 |
| 图片有焦点时 | `Enter` 或空格 | 切换放大和适屏 |
| 视频 | 空格 | 播放或暂停 |
| 视频 | `M` | 切换声音 |
| 视频 | `F` | 进入或退出清屏 |
| 进度条有焦点时 | `←` `↓` 后退，`→` `↑` 前进 | 每次 1 秒，按住 `Shift` 每次 5 秒。`Home` 和 `End` 跳到片头和片尾 |
| 灯箱 | `Esc` | 拖动进度时取消并回到起点。菜单、报告、清屏或图片放大时先退出当前状态。其余时候关闭灯箱 |

菜单和对话框优先处理按键。焦点在按钮或链接时，空格留给该控件。倍速选择框有焦点时，灯箱只接收 `M` 和 `Esc`。拖动进度时只有 `Esc` 生效。用鼠标或触屏操作进度条后，控制栏淡出时方向键恢复导航。

## 技术栈

Svelte 5、TypeScript、Vite 8 和 Sass。图标来自 `unplugin-icons` 和 `@iconify-json/mdi`。JPEG 局部解码器使用独立的 Worker 和随仓库提供的 WebAssembly 文件。This software is based in part on the work of the Independent JPEG Group.

模块分工、列表与历史、滚动定位、图片内存和超大原图的处理见[架构与实现](docs/ARCHITECTURE.md)。

## 本地开发

建议与 CI 一致，使用 Node.js 26 和 pnpm 12。部分测试直接导入 TypeScript 源文件。浏览器测试默认使用本机 Google Chrome，也可以安装 Playwright 的浏览器内核。

```sh
pnpm install --frozen-lockfile
pnpm dev:start
```

开发服务器默认地址为 `http://localhost:5173/`。[Surge 脚本](docs/SURGE.md)负责解析实际的 Reddit 列表，前端读取 JSON。构建、单元测试和使用模拟数据的浏览器测试均可独立进行。

### 检查与测试

日常开发先从[任务索引](docs/ACCEPTANCE.md#任务索引)找用户动作、决策和代码入口。场景命令用于快速回归，交付范围看[验证流程](docs/ACCEPTANCE.md#运行测试)。跨会话任务按[交接核验](docs/ACCEPTANCE.md#交接核验)保留本地证据。

```sh
pnpm run check:changed A4 A7           # 合并用户动作、交接场景和路径，只推荐检查
pnpm run check:scene A7                # 翻页与弱网
pnpm run check:scene A4 A7 --list      # 预览合并后的用例和内核，去掉 --list 运行
pnpm run check:index                   # 检查本地文档链接和场景、决策、用例索引
pnpm run check:handoff --status        # 查看长任务的起点、分工和待复核项
pnpm run check:handoff                 # 核对本地任务、完整报告、工作区和独立复核记录
pnpm run check:standards --base HEAD~1 # 复核上次提交和本地改动中的验收标准变化
```

场景命令使用与下方跨浏览器回归相同的 Playwright 内核，按所选用例决定需要哪些内核。本地 `check:standards` 和 `check:changed` 依次取 `--base REF`、`MATRIX_BASE`、[交接起点](docs/ACCEPTANCE.md#交接核验)、HEAD。完整审查使用同一默认基准。有交接起点时，`MATRIX_BASE` 需要指向该提交。GitHub 在 Chromium 任务中对比拉取请求的目标提交或推送前的分支头，无基准时明确标为跳过。实际改变验收标准需[独立复核](docs/ACCEPTANCE.md#代码审查)。

```sh
pnpm validate
pnpm run lint
pnpm run format:check
pnpm run test:coverage
pnpm run test:browser
pnpm run report:paths
pnpm run report:ux
```

`validate` 检查 Svelte 和 TypeScript，错误和警告都会使检查失败。`test` 覆盖列表状态、存储、图片解码、手势和构建资源检查。未设置 `MATRIX_PARSER` 时跳过外部解析器用例。浏览器测试默认在临时目录构建，使用独立浏览器会话和模拟数据。

`lint` 使用 ESLint 检查源码、脚本、通用测试和基线测量工具，包含未使用变量、显式 `any`、重复导入、行尾空白和 Svelte 编译问题。`format:check` 使用 Prettier 检查项目、Lint 和 CI 配置。

`test:coverage` 运行一次完整的 `pnpm test`（`test:core` 为兼容别名），通过 c8 为 `src/**/*.ts` 输出文本、HTML、LCOV 和 JSON 摘要。可打开 `coverage/index.html` 检查各模块。该指标只反映 Node 测试执行到的代码，包含未执行的 TypeScript 文件，受 Vite 转换影响。浏览器中的组件模板、交互和 Worker 执行不计入这项覆盖率。

[覆盖率脚本](scripts/report-coverage.mjs)要求行、函数和分支覆盖率分别至少达到 53%、66% 和 75%。`src/store/` 中的 `listing.svelte.ts`、`persistence.ts` 和 `webValue.svelte.ts` 各自行覆盖率还要达到 90%。报告缺失或未达标会使检查失败。

#### 跨浏览器回归

Node 测试通过 Vite 的 SSR 模式验证业务逻辑。浏览器测试单独编译 `tests/support/runes.svelte.ts`，在 Chromium 和 WebKit 的客户端运行时检查列表与卡片的引用、请求状态与列表各自的更新次数、网格切换和提示替换。测试入口只在内存中生成，不进入网站产物。浏览器用例还会在两个标签页并发修改设置，验证失败重试和跨页同步。

```sh
pnpm exec playwright-core install chromium-headless-shell webkit
pnpm run test:core
pnpm run test:scale
pnpm run test:chromium
MATRIX_BROWSER=webkit pnpm run test:portable
```

- `test:core` 与 `pnpm test` 自动收集顶层 Node 测试和 JPEG 区域测试，覆盖列表、存储、图片、视频、手势、规模及构建发布逻辑。
- `test:scale` 在 Node 中开启显式垃圾回收，检查大列表增量布局、窗口规模、历史快照隔离、游标和锚点恢复。用例见[规模测试](tests/feed-scale.test.mjs)，预算与实测值见[列表堆内存](docs/BASELINE.md#列表堆内存)。测试未计入浏览器绘制和图片解码，耗时只在相同环境下比较。
- `test:portable` 每次在一个内核上运行可移植用例，上面的命令指定 WebKit。两个内核使用同一批模拟数据，检查翻页重试、灯箱、跳跃、图集、滚动、搜索历史恢复、404 页面、旧数据兼容、存储恢复和长列表回收。用例模拟断网、慢响应、预取失败、触屏横竖屏切换和缩放，通过页面可见性事件模拟切后台。在 390px 和 900px 宽的窗口检查网格间距，并采样截图像素确认网格和灯箱显示原图。
- `test:chromium` 使用 Chromium 运行全部 `tests/browser/*.test.mjs`，在可移植测试的基础上增加首页、列表、交互和虚拟网格测试。完整的 `test:browser` 包含依赖 Chrome 调试协议的手势用例，只适合 Chrome 或 Chromium。

设置 `MATRIX_SOAK=1` 可延长[长滚动测试](docs/BASELINE.md#浏览器长滚动)。日志报告挂载卡片数和存活的图片 Blob URL 数量峰值。Chromium 还会通过弱引用抽样图片节点，在强制垃圾回收后检查已卸载的图片是否仍被持有。真机内存占用仍需单独测量。

#### 本地文件与基线复测

- 运行 `pnpm run report:baseline video` 抽查当前构建的静音换帖和开声连滑，运行 `pnpm run report:baseline retention` 检查反复打开和关闭后的资源释放。历史对照、素材和日志说明见[复测入口](docs/BASELINE.md#复测入口)。这些长测单独运行，日常审查不自动启动。
- 可复用工具和测试输入随 Git 保存。一次性实验、截图和对照构建放到工作树外的临时目录。`coverage/`、`dist-pages/` 可分别用 `pnpm run test:coverage` 和 `pnpm run build` 重建。
- `reports/` 只存当前本地审查报告与[交接记录](docs/ACCEPTANCE.md#交接核验)。切换任务前成对归档。删除后可以重新验证，无法自动找回此前的任务分工和复核结论。

#### 持续集成

[GitHub Actions](.github/workflows/tests.yml) 在普通分支推送和拉取请求时分两台机器执行 `pnpm run review`。Linux 跑静态检查、单元测试和 Chromium，macOS 跑 WebKit。Linux 版 WebKit 的视频行为与 Safari 有差异。两边各自构建，分别设置 `MATRIX_REVIEW=chromium` 和 `MATRIX_REVIEW=webkit`。本地不设该变量时全跑。

工作流合入默认分支后支持手动运行，并于每周五上海时间 10 点检查默认分支。这两种运行都启用长滚动，其余运行只滚动一轮。任务摘要包含各步骤状态、覆盖率、体积和模拟触屏计时。计时用于观察，行为断言参与检查。工作流只读仓库，不执行部署。

#### 体积与性能

- 在 `pnpm run build` 后运行 `pnpm run report:size` 查看 gzip 体积、模块占比和增减。应用包含入口和按需加载的 JS、CSS，解码器单列所有 Wasm 和 JPEG、PNG Worker。入口 HTML 直接引用的 JS 和 CSS 合计超过[脚本上限](scripts/report-size.mjs)时检查失败。总量增长超过提示阈值时，交付需说明原因。
- `pnpm run report:paths` 观察 Chromium 冷启动到首页、版块和灯箱的累计代码量，只报告不拦截。两份报告都包含在 `pnpm run review` 中，口径和对照见[体积基线](docs/BASELINE.md#构建体积与冷启动路径)。
- `pnpm run report:ux` 在模拟触屏下测量浏览体验。比较不同构建时，按[相同环境下的测量方法](docs/BASELINE.md#浏览体验)取样。

### 网页构建

使用 `pnpm run build` 生成 `dist-pages/`，资源根路径为 `/redditMatrix/`。原有的 `pnpm run build:app` 仍可作为同一命令的别名。开发服务器使用根路径 `/`。

构建时检查入口 HTML 引用的脚本、样式、图标、清单及清单内的图标。路径错误、文件缺失或为空都会使构建失败。运行 `pnpm dev:preview` 可预览生成的静态网页。

手机真机测试用 `pnpm run dev:lan`。它先构建，再在 4443 端口用自签名证书提供 HTTPS 预览，并打印手机要打开的局域网地址。证书按本机局域网 IP 生成在 `node_modules/.cache/lan-https/`，IP 变化时自动重建。

Safari 首次打开这台开发机的预览地址时可能提示「此连接非私人连接」，确认地址后点「显示详细信息」再点「访问此网站」。测性能请用 HTTPS，原因见[真机测量](docs/BASELINE.md#真机测量)。实际列表仍需手机上的 [Surge 模块](docs/SURGE.md)。

## 部署到 GitHub Pages

GitHub Pages 使用 `pages` 分支根目录。运行 `pnpm run deploy` 会发布到当前仓库的 `origin`。

[发布脚本](deploy.sh)在检查和构建前记录远端 `pages` 分支的提交。通过类型、代码规范检查和单元测试后，在独立临时目录生成 Pages 产物，添加 `404.html` 和 `.nojekyll`。两个内核测试同一份产物，每个浏览器用例只跑一次。WebKit 跑 `test:portable`，Chromium 跑 `test:rest`。部署前不必另跑 `pnpm run review`。

如果此时远端分支已变化，本次发布会中止。内容相同则跳过提交，其余情况基于原提交做普通快进推送。
