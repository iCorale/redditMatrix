# Reddit Matrix

在网页中以瀑布流形式浏览 Reddit 图片版块（subreddit）。支持桌面和手机浏览器，构建产物为静态网页。

---

## 产品与开发

开发前读 [AGENTS.md](AGENTS.md)。产品原则和具体行为见[交互约定](docs/UX.md)，历史取舍见[决策记录](docs/DECISIONS.md)，模块分工和实现细节见[架构与实现](docs/ARCHITECTURE.md)。交付时按[验收场景](docs/ACCEPTANCE.md)选择路径，按[测量方法与基线](docs/BASELINE.md)比较性能。列表来源与脚本维护见 [Surge 说明](docs/SURGE.md)。

运行 `pnpm run review` 执行完整自动检查，结果在 `reports/review.md`。每周审查的 Agent 指令、复测和报告要求见[审查流程](docs/ACCEPTANCE.md#完整审查)。

## 目录

- [功能特性](#功能特性)
- [技术栈](#技术栈)
- [本地开发](#本地开发)
- [部署到 GitHub Pages](#部署到-github-pages)

---

## 功能特性

| 功能 | 说明 |
|------|------|
| **图片瀑布流** | 自适应多列布局，按滚动位置挂载和卸载卡片。点按直接看图，网格不再提供多选复制 |
| **五种排序** | Best / Hot / New / Top / Rising，切换时自动重载。左右键移动排序焦点，按 Enter 或空格确认。排序偏好通过 `localStorage` 按版块持久化。最受欢迎时，排序下方可点选现在、今天、本周、本月、今年、全部 |
| **Lightbox 全屏预览** | 上下滑动、滚轮或 ↑↓ 切换帖子。左右滑动或 ←→ 切换图集内的图片。单图或图集首张向右滑可返回网格，桌面可点击导航按钮或按 Esc 关闭 |
| **视频灯箱** | 版块灯箱里的视频使用固定在底部的进度条。按住左右拖动时大画面跟着走，上移后横拖可精调，松手精确跳转，拖动时按 Esc 取消。进度条获得焦点后，方向键调整 1 秒，配合 Shift 调整 5 秒。用指针操作后，控制栏淡出时方向键恢复换帖功能。 |
| **Lightbox 图片缩放** | 右上角放大镜（Z）以视野中心为准，第一次放大到适屏的 2.5 倍，之后每点一次放大到当前的 2 倍，最多到 1:1。点「1:1」可直接按原始大小查看，一个原图像素对应一个屏幕物理像素。到达 1:1 后点减号返回全图。手机单击显示或隐藏工具栏，双击在触点放大到适屏的 2.5 倍，放大时双击返回全图。支持双指缩放和拖动。桌面端点击图片放大，可滚动平移，再次点击或按 Esc 缩小。 |
| **Lightbox 内无限预加载** | 进入最后 3 个帖子时自动请求下一页。仅在最后一个帖子等待下一页时显示底部加载指示。图集内换图不请求下一页 |
| **关闭 Lightbox 自动定位** | 关闭时定位到当前帖子的封面卡片。展开模式定位到具体图片。回到同一列表后可以继续浏览上次打开的那张图 |
| **Redgifs 内容支持** | 识别 `redgifs.com` 链接，瀑布流展示缩略图（标注播放图标）。灯箱拿到视频文件后用底部进度条播放。查询失败静默重试一次，仍失败时提示重新加载；作品已删除时提示不可用并给出 Redgifs 链接，不嵌入会挡住滑动的网页播放器 |
| **多图 Gallery 支持** | 默认折叠，每帖只显示首图，左上角标注张数。首页的「外观设置 → 图集展示」可改为逐张展开，浏览器会记住选择 |
| **换帖测量** | 点版块顶部的波形按钮，在面板中开启或关闭测量。开启时按钮显示强调色和圆点。灯箱顶部显示图片可用或视频首帧耗时，点开看详情。版块和灯箱都能查看、筛选和复制报告。仅当前标签页有效，兼容 `?debug=1` |
| **继续加载** | 已摆开的卡片接近用完时再向 Reddit 要下一页。同一时间只有一个请求。新帖先去重再追加 |
| **右下角按钮** | 版块页从上到下是相关版块、刷新、跳跃。刷新保留旧列表，成功后回到顶部。↓ 直达已加载列表底部，↑ 直达顶部。到达任一端后自动切换方向。跳跃不会请求下一页。 |
| **版块搜索** | 支持在指定 subreddit 内关键词搜索 |
| **最近浏览** | 成功读到帖子的版块会移到最前，封面用这一页里第一张能显示的图。删除记录支持撤销。 |
| **首页筛选** | 输入版块名或 Reddit 版块、帖子链接即可筛选「最近」与「发现」，返回首页时保留输入。「发现」使用随应用发布的[通用主题](assets/discover.json)。 |
| **模糊搜索** | 用 TypeScript 在本地搜索历史中匹配关键词 |
| **网页快捷方式** | 可将网页添加到主屏幕，保留 Web App Manifest 和站点图标 |
| **版块列表** | Surge 脚本处理 Reddit 的列表页面，前端读取 JSON，跳过明确标记为成人内容的帖子 |
| **深色/浅色主题** | 自动跟随系统 `prefers-color-scheme` |

---

### 视频灯箱

版块灯箱播放视频时用同一套进度条。帖子地址是 MP4 或 WebM 直链时直接播放，Redgifs 解析出视频文件后也走这一套。拖动时大画面跟着手指更新，松手后再精确跳到松开的时间。

手机底部播放栏、桌面宽屏右上角可选 0.5× 至 2×。在画面或周围留白长按约 0.28 秒临时使用 2×，顶部居中显示圆形倍率提示。向下滑动时，白色圆环随距离填充。填满后松手锁定 2×，提前松手或滑回再松手则恢复。锁定后提示向两侧展开显示锁图标，约 0.8 秒后淡出。切换视频或经过图片仍会保留倍速，再次长按直接恢复 1×，点击播放栏的 2x 则恢复锁定前的速度。关闭灯箱后恢复 1×。手机上下滑动切换帖子，触屏模式隐藏导航箭头。图片和直链视频的底部都显示标题、作者、点赞、评论、时间和帖子序号；视频的这些信息在进度条上方。点击双斜箭头或按 F 清屏，隐藏标题、操作栏和进度条，保持画面比例和播放状态。轻点画面、按 F 或按 Esc 恢复，切换内容也会退出清屏。按 M 或点击扬声器切换声音。浏览器拒绝有声自动播放时，仅当前视频临时静音，下一条仍按用户的选择播放。

## 技术栈

Svelte 5、TypeScript、Vite 8 和 Sass。图标来自 `unplugin-icons` 和 `@iconify-json/mdi`。JPEG 局部解码器使用独立的 Worker 和随仓库提供的 WebAssembly 文件。This software is based in part on the work of the Independent JPEG Group.

模块分工、列表与历史、滚动定位、图片内存和超大原图的处理见[架构与实现](docs/ARCHITECTURE.md)。

## 本地开发

建议与 CI 一致，使用 Node.js 26 和 pnpm 12。部分测试直接导入 TypeScript 源文件。浏览器测试默认使用本机 Google Chrome，也可以安装 Playwright 的浏览器内核。

```sh
pnpm install --frozen-lockfile
pnpm dev:start
```

开发服务器默认地址为 `http://localhost:5173/`。前端读取 JSON，实际列表依赖单独维护的 Surge 脚本。构建、单元测试和使用模拟数据的浏览器测试均可独立进行。

### 检查与测试

日常开发先从[任务索引](docs/ACCEPTANCE.md#任务索引)找用户动作、决策和代码入口。场景命令用于快速回归，交付范围看[验证流程](docs/ACCEPTANCE.md#运行测试)。跨会话任务按[交接核验](docs/ACCEPTANCE.md#交接核验)保留本地证据。

```sh
pnpm run check:changed                 # 根据工作区改动推荐检查，只列建议
pnpm run check:scene A7                # 翻页与弱网
pnpm run check:scene A4 A7 --list      # 预览合并后的用例和内核，去掉 --list 运行
pnpm run check:index                   # 检查本地文档链接和场景、决策、用例索引
pnpm run check:handoff                 # 核对本地任务、完整报告、工作区和独立复核记录
pnpm run check:standards --base HEAD~1 # 复核上次提交和本地改动中的验收标准变化
```

场景命令使用与下方跨浏览器回归相同的 Playwright 内核，按所选用例决定需要哪些内核。`check:standards` 与 `check:changed` 省略 `--base` 时从 HEAD 比较。完整审查含索引检查和变更提示，本地可用 `MATRIX_BASE` 指定基准。GitHub 在 Chromium 任务中对比拉取请求的目标提交或推送前的分支头，无基准时明确标为跳过。实际改变验收标准需[独立复核](docs/ACCEPTANCE.md#代码审查)。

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

`lint` 使用 ESLint 检查源码、脚本和通用测试，包含未使用变量、显式 `any`、重复导入、行尾空白和 Svelte 编译问题。`format:check` 使用 Prettier 检查项目、Lint 和 CI 配置。

`test:coverage` 运行一次完整的 `pnpm test`（`test:core` 为兼容别名），通过 c8 为 `src/**/*.ts` 输出文本、HTML、LCOV 和 JSON 摘要。可打开 `coverage/index.html` 检查各模块。该指标只反映 Node 测试执行到的代码，包含未执行的 TypeScript 文件，受 Vite 转换影响。浏览器中的组件模板、交互和 Worker 执行不计入这项覆盖率。

`scripts/report-coverage.mjs` 检查行、函数和分支覆盖率，最低分别为 53%、66% 和 75%。`src/store/listing.svelte.ts`、`src/store/persistence.ts` 和 `src/store/webValue.svelte.ts` 各自的行覆盖率还要达到 90%。报告缺失或未达标会使检查失败。

#### 跨浏览器回归

Node 测试通过 Vite 的 SSR 模式验证业务逻辑。浏览器测试单独编译 `tests/support/runes.svelte.ts`，在 Chromium 和 WebKit 的客户端运行时检查列表与卡片的引用、请求状态与列表各自的更新次数、网格切换和提示替换。测试入口只在内存中生成，不进入网站产物。浏览器用例还会在两个标签页并发修改设置，验证失败重试和跨页同步。

```sh
pnpm exec playwright-core install chromium-headless-shell webkit
pnpm run test:core
pnpm run test:scale
pnpm run test:chromium
MATRIX_BROWSER=webkit pnpm run test:portable
```

`test:core` 与 `pnpm test` 自动收集顶层 Node 测试和 JPEG 区域测试，覆盖列表、存储、图片、视频、手势、规模及构建发布逻辑。另跑 `test:scale` 开启显式垃圾回收并检查堆预算。`test:portable` 用同一批模拟数据检查翻页重试、灯箱、跳跃、图集、滚动、搜索历史恢复、404 页面、旧数据兼容、存储恢复和 5 万张图片的列表回收。两种内核均模拟断网与慢响应、后台切换、预取失败、触屏横竖屏切换和缩放。测试通过触发页面可见性事件模拟后台状态。还会在 390px 和 900px 宽的窗口中检查网格间距，并采样截图像素，确认网格和灯箱都显示原图。完整的 `test:browser` 包含依赖 Chrome 调试协议的手势用例，只适合 Chrome 或 Chromium。

`test:chromium` 使用 Chromium 运行全部 `tests/browser/*.test.mjs`，在可移植测试的基础上增加首页、列表、交互和虚拟网格测试。设置 `MATRIX_SOAK=1` 可把 2,000 张图片的滚动测试从 1 轮延长到 10 轮，共 240 次滚动。日志报告挂载卡片数和存活的图片 Blob URL 数量峰值。Chromium 还会通过弱引用抽样图片节点，在强制垃圾回收后检查已卸载的图片是否仍被持有。真机内存占用仍需单独测量。

`test:scale` 在 Node 中按每页 50 条追加 1 万和 5 万条模拟帖子，检查增量布局、窗口规模、历史快照隔离和锚点恢复。单个列表及两套布局的堆增量须低于 8 MiB 加每帖 1.5 KiB。另一个用例依次保存 6 份各 5 万帖的快照，检查仅保留最后两份且游标完整，堆增量低于 55 MiB。连续追加 15 万张的用例检查游标、活动列表规模和恢复后的位置序号，堆增量低于 35 MiB。测试使用 Node 显式垃圾回收，未计入浏览器绘制和图片解码。耗时只用于同环境比较。

GitHub Actions 在普通分支推送和拉取请求时，把 `pnpm run review` 分到两台机器：Linux 跑静态检查、单元测试和 Chromium，macOS 跑 WebKit。Linux 版 WebKit 的视频行为和 Safari 不同，不用它。两边各自构建，由 `MATRIX_REVIEW=chromium|webkit` 选择，不设则全跑。工作流合入默认分支后，支持手动运行，并于每周五上海时间 10 点检查默认分支。这两种运行 10 轮长滚动，其余 1 轮。任务摘要包含各步骤状态、覆盖率、体积和模拟触屏计时。计时用于观察，行为断言参与检查。工作流只读仓库，不执行部署。

在 `pnpm run build` 后运行 `pnpm run report:size` 查看 gzip 体积、模块占比和增减。应用包含入口和按需加载的 JS、CSS，解码器单列（所有 Wasm 和 JPEG、PNG Worker）。只有入口 HTML 直接引用的 JS 和 CSS 超过脚本中的上限才失败，用来发现误打包。合计比基线增长超过 2 KiB 时，报告会要求说明原因。

`pnpm run report:paths` 观察 Chromium 冷启动到首页、版块和灯箱的累计代码量，只报告不拦截。两份报告都包含在 `pnpm run review` 中，口径和对照见[体积基线](docs/BASELINE.md#构建体积与冷启动路径)。

### 网页构建

使用 `pnpm run build` 生成 `dist-pages/`，资源根路径为 `/redditMatrix/`。原有的 `pnpm run build:app` 仍可作为同一命令的别名。开发服务器使用根路径 `/`。

构建时检查入口 HTML 引用的脚本、样式、图标、清单及清单内的图标。路径错误、文件缺失或为空都会使构建失败。运行 `pnpm dev:preview` 可预览生成的静态网页。

手机真机测试用 `pnpm run dev:lan`。它先构建，再在 4443 端口用自签名证书提供 https 预览，并打印手机要打开的局域网地址。证书按本机局域网 IP 生成在 `node_modules/.cache/lan-https/`，IP 变化时自动重建。Safari 首次打开会提示「此连接非私人连接」，点「显示详细信息」再点「访问此网站」。不要用 `http://10.x` 之类的地址测性能：这类页面不是安全上下文，WebKit 运行脚本和 WebAssembly 会慢很多，见[验收场景](docs/ACCEPTANCE.md)。列表仍需手机上的 Surge 模块，见 [Surge 维护说明](docs/SURGE.md)。

## 部署到 GitHub Pages

GitHub Pages 使用 `pages` 分支根目录。运行 `pnpm run deploy` 会发布到当前仓库的 `origin`。

脚本在检查和构建前记录远端 `pages` 分支的提交。通过类型、代码规范检查和单元测试后，在独立临时目录生成 Pages 产物，添加 `404.html` 和 `.nojekyll`，再测试这份产物，每个浏览器用例只跑一次：能用 WebKit 的用 WebKit，其余用 Chromium。部署前不必另跑 `pnpm run review`。如果此时远端分支已变化，本次发布会中止。内容相同则跳过提交，其余情况基于原提交做普通快进推送。
