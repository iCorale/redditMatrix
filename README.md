# Reddit Matrix

一个以瀑布流图片墙形式浏览 Reddit 图片版块（subreddit）的应用，同时提供 GitHub Pages 和 Capacitor 两种 Web 构建。

---

## 目录

- [功能特性](#功能特性)
- [项目架构](#项目架构)
- [技术栈](#技术栈)
- [本地开发](#本地开发)
- [部署到 GitHub Pages](#部署到-github-pages)
- [原生移动端构建](#原生移动端构建)
- [注意事项](#注意事项)

---

## 功能特性

| 功能 | 说明 |
|------|------|
| **图片瀑布流** | 自适应多列布局，按滚动位置挂载和卸载卡片 |
| **五种排序** | Best / Hot / New / Top / Rising，切换时自动重载。点击已选中的 Tab 触发刷新。排序偏好通过 `localStorage` 按版块持久化 |
| **Lightbox 全屏预览** | 点击图片全屏显示原始分辨率。支持键盘左右切换。点击外部或按 Esc 关闭 |
| **视频灯箱** | 版块灯箱里的视频使用固定在底部的进度条。按住左右拖动时大画面跟着走，上移后横拖可精调，松手精确跳转，拖动时按 Esc 取消。进度条获得焦点后，方向键调整 1 秒，配合 Shift 调整 5 秒。 |
| **Lightbox 图片缩放** | 右上角放大镜（Z）以视野中心为准，第一次放大到适屏的 2.5 倍，之后每点一次放大到当前的 2 倍，最多到 1:1。点「1:1」可直接按原始大小查看，一个原图像素对应一个屏幕物理像素。到达 1:1 后点减号返回全图。手机单击显示或隐藏工具栏，双击在触点放大到适屏的 2.5 倍，放大时双击返回全图。支持双指缩放和拖动。桌面端点击图片放大，可滚动平移，再次点击或按 Esc 缩小。 |
| **Lightbox 内无限预加载** | 浏览至距末尾 3 张时自动后台加载下一批，无需退出 Lightbox。仅在停留于最后一张且正在请求下一页时显示加载动画 |
| **关闭 Lightbox 自动定位** | 关闭后页面平滑滚动至最后查看的图片并高亮轮廓。距离近时 ease-in-out 缓动，距离远时瞬间跳转 + 轮廓环闪烁 |
| **Redgifs 内容支持** | 识别 `redgifs.com` 链接，瀑布流展示缩略图（标注播放图标）。灯箱拿到视频文件后用底部进度条播放，否则嵌入 iframe |
| **多图 Gallery 支持** | Reddit 多图帖子展开为独立卡片，Lightbox 内可左右切换 |
| **继续加载** | 已摆开的卡片接近用完时再向 Reddit 要下一页。同一时间只有一个请求。新帖先去重再追加 |
| **滚动快捷按钮** | 在版块页一次跳过大约 6 屏。本地内容不够时停住等待，不会自己跳。靠近顶部时向上变为回到顶部。列表真正结束时，再向下会到末尾并变成回到顶部 |
| **版块搜索** | 支持在指定 subreddit 内关键词搜索 |
| **最近浏览** | 成功读到帖子的版块会移到最前，封面用这一页里第一张能显示的图。删除记录支持撤销。 |
| **首页筛选** | 输入版块名或 Reddit 版块、帖子链接即可筛选「最近」与「发现」，返回首页时保留输入。 |
| **模糊搜索** | 用 TypeScript 在本地搜索历史中匹配关键词 |
| **PWA 安装支持** | 可安装到桌面/手机主屏幕（通过 Web App Manifest，无 Service Worker） |
| **版块列表** | Surge 脚本处理 Reddit 的列表页面，前端读取 JSON |
| **深色/浅色主题** | 自动跟随系统 `prefers-color-scheme` |
| **原生移动端** | 通过 Capacitor 封装为 iOS / Android 应用 |

---

### 视频灯箱

版块灯箱播放视频时用同一套进度条。帖子地址是 MP4 或 WebM 直链时直接播放，Redgifs 解析出视频文件后也走这一套。拖动时大画面跟着手指更新，松手后再精确跳到松开的时间。

## 项目架构

| 模块 | 负责的行为 |
| --- | --- |
| `src/App.svelte`、`src/utils/routes.ts`、`navigation.svelte.ts` | 按需加载页面，解析路径与查询参数，处理前进和后退 |
| `src/pages/r/[subreddit].svelte` | 按版块、搜索词、排序和时间范围创建列表，协调导航和刷新 |
| `src/store/listing.ts` | 管理请求、取消、去重、游标、重试和结束状态 |
| `src/utils/history.ts` | 统一读写页面和灯箱的浏览器历史条目 |
| `src/store/visits.ts`、`src/utils/feed/position.ts` | 按布局实例保存最近访问的列表，记录和恢复滚动锚点、偏移与图片尺寸 |
| `src/store/feed.svelte.ts`、`ordering.svelte.ts`、`selection.ts` | 通过布局上下文共享搜索和多选模式、排序、选中项以及刷新和跳跃操作 |
| `src/store/persistence.ts`、`user.ts`、`theme.ts` | 持久化最近浏览、封面、搜索记录和主题。根组件挂载时应用主题，卸载时移除监听 |
| `src/utils/api.ts`、`src/utils/feed/model.ts` | 校验 JSON 字段，展开图集并转换成通用帖子类型。排序选项和帖子类型独立于请求实现 |
| `src/utils/photo/window.ts`、`src/utils/feed/` | 瀑布流几何布局、可见范围、图片加载优先级、跳跃和返回定位 |
| `src/utils/feed/scheduler.ts` | 合并帧内任务、计算快速滚动的预测距离、取消过期任务，区分图片更新和翻页检查 |
| `src/components/Grid.svelte`、`Card.svelte` | 挂载附近卡片，按原图地址加载图片，报告真实尺寸和用户操作 |
| `src/utils/photo/file.ts`、`scheduler.ts`、`cache.ts`、`photos.ts` | 分别处理原文件读取、下载与解码排队、缓存预算与资源释放、图片准备与订阅 |
| `src/components/lightbox/session.svelte.ts` | 每个网格有独立的灯箱会话，负责按需加载、操作取消、换图、焦点和进出动画 |
| `src/components/Lightbox.svelte`、`lightbox/Caption.svelte`、`Navigation.svelte`、`hints.svelte.ts` | 灯箱界面、图片说明、翻页控件和按时消失的提示 |
| `src/utils/viewer/touch.svelte.ts`、`photoZoom.svelte.ts` | 触摸手势、缩放与平移 |
| `VideoPlayer.svelte`、`VideoTimeline.svelte` | 播放状态、拖动进度和画面同步 |
| `src/utils/search.ts` | 只匹配本地搜索历史，空输入显示完整历史 |

构建时，`scripts/check-architecture.mjs` 读取 Vite 解析后的运行时依赖，检查入口可达的 TypeScript 和 Svelte 模块，包括动态导入。依赖方向为 `pages → components → store → utils`，可直接引用更低层。允许同层引用，发现循环或反向依赖时构建失败。纯类型导入不参与检查。灯箱会话需要页面状态和组件，放在 `components/lightbox`。滚动预测、布局等无界面的算法放在 `utils`。

### 列表和导航

- 每次只请求一页。切换数据来源会中止旧请求。即使旧请求稍后返回，也无法改写当前列表。
- 只有空数组表示结束。请求失败时保留游标，整页重复时按最后一条帖子的 `postName` 更新游标。两种情况都等待新的滑动手势或灯箱末尾翻页，布局变化不会重试。
- 再次点击当前排序会刷新第一页。等待时保留原列表，成功后替换，失败后仍可从原游标继续翻页。
- 浏览器历史只记录访问标识 `rmFeed` 与灯箱中的图片 ID `rmLightbox`。内存最多保留 6 次访问，包括空结果和首屏失败状态。快照合计超过 10 万帖时，按保存顺序整份移除最早的记录。最新一份即使单独超限也会完整保留，避免截断游标与锚点。切换列表时先读取即将恢复的记录，再保存离开页。若目标在导航前已被移除，则需要重新加载。快速前进或后退时，尚未完成的定位不会覆盖原锚点。恢复时优先保留图片相对视口的位置，找不到时使用原滚动位置。
- 多选按图片 ID 保存，按列表顺序复制。卡片卸载不影响已选项目。切换列表或刷新成功才重置选择。
- 读取存储失败时，新操作暂存在内存中，后续修改会触发重读。读到旧数据后合并修改并串行写入。若始终不能读取，关闭页面后未保存的修改会丢失。

## 技术栈

Svelte 5、TypeScript、Vite 8、Sass 和 Capacitor 3。图标来自 `unplugin-icons` 和 `@iconify-json/mdi`。JPEG 局部解码器使用独立的 Worker 和随仓库提供的 WebAssembly 文件。

入口使用 `mount`，`svelte.config.js` 对全部组件启用 runes 模式。组件通过 `$props` 接收数据和回调，通过 snippet 组合布局。列表请求、图片订阅和持久化仍使用 Svelte store，继续由订阅生命周期管理资源。

### 响应式状态与组件通信

- 路由、排序和交互模式由上下文内的 runes 管理。使用 `navigation.route`、`feed.mode`、`ordering.sort` 等只读属性时，在模板、`$derived` 或 `$effect` 中读取，避免初始化时解构后只保留初始值。
- 版块页拥有帖子列表。导航栏和浮动按钮通过当前页面的 getter 判断是否有帖子。只有用户手动选择排序时才写入偏好，历史恢复只修改当前显示值。
- 搜索、多选和灯箱共用互斥的 `feed.mode`。布局在切换访问时重置交互状态，首次挂载列表保留用户提前输入的搜索词。前进到灯箱历史条目会退出搜索或多选。
- 多选使用 `SvelteMap` 按图片 ID 更新。卡片只订阅是否处于多选模式及自身的选中状态。复制操作记录选择版本，迟到的剪贴板结果不会清空用户重新选择的内容。
- 导航栏统一处理搜索提交和关闭。输入框和导航栏共享尚未提交的搜索词，历史建议通过回调提交。相关版块请求只跟随版块名变化，切换版块时由 `getAbortSignal()` 取消旧请求。
- 首次查看图片时按需加载灯箱。加载期间开始搜索、多选、跳跃、更改排序、刷新列表或按 Esc 会取消打开操作。模块稍后返回时不会重新打开旧图。取消恢复时只退回当前访问的灯箱条目。灯箱会话维护当前图片序号，只有会话接受换图后，界面才重置图片加载状态。

路由基于浏览器 History API。组件初始化时调用 `useNavigation()` 获取只读的 `route` 和 `navigate` 函数，版块链接统一用 `feedPath(name, query)` 生成。路由自动应用 Vite 的 `BASE_URL`。主动导航时比较解码后的版块和搜索词，尾斜杠或空格编码差异不会重复入栈。前进和后退时还会比较访问标识，同一网址的不同访问可以分别恢复列表、排序和滚动位置。灯箱沿用所属列表的访问标识，翻图不会重新加载列表。

## 本地开发

建议与 CI 一致，使用 Node.js 26 和 pnpm 12。部分测试直接导入 TypeScript 源文件。浏览器测试默认使用本机 Google Chrome，也可以安装 Playwright 的浏览器内核。

```sh
pnpm install --frozen-lockfile
pnpm dev:start
```

开发服务器默认地址为 `http://localhost:5173/`。前端读取 JSON，实际列表依赖单独维护的 Surge 脚本。构建、单元测试和使用模拟数据的浏览器测试均可独立进行。

### 检查与测试

```sh
pnpm validate
pnpm run lint
pnpm run format:check
pnpm run test:coverage
pnpm test
pnpm run test:browser
```

`validate` 检查 Svelte 和 TypeScript，错误和警告都会使检查失败。`test` 覆盖列表状态、存储、图片解码、手势和构建资源检查。未设置 `MATRIX_PARSER` 时跳过外部解析器用例。浏览器测试默认在临时目录构建，使用独立浏览器会话和模拟数据。

`lint` 使用 ESLint 检查源码、脚本和通用测试，包含未使用变量、显式 `any`、重复导入、行尾空白和 Svelte 编译问题。`format:check` 使用 Prettier 检查项目、Lint 和 CI 配置。

`test:coverage` 运行一次 `test:core`，通过 c8 为 `src/**/*.ts` 输出文本、HTML、LCOV 和 JSON 摘要。可打开 `coverage/index.html` 检查各模块。该指标只反映 Node 测试执行到的代码，包含未执行的 TypeScript 文件，受 Vite 转换影响。浏览器中的组件模板、交互、Worker 和原生端验证不计入这项覆盖率。

#### 跨浏览器回归

```sh
pnpm exec playwright-core install chromium-headless-shell webkit
pnpm run test:core
pnpm run test:scale
pnpm run test:chromium
MATRIX_BROWSER=webkit pnpm run test:portable
```

`test:core` 检查列表、存储、图片、手势和构建发布逻辑。`test:portable` 用同一批模拟数据检查翻页重试、灯箱、跳跃、多选、滚动、搜索历史恢复、404 页面和原生构建入口。两种内核均模拟断网与慢响应、后台切换、预取失败、触屏横竖屏切换和缩放。测试通过触发页面可见性事件模拟后台状态。还会在 390px 和 900px 宽的窗口中检查网格间距，并采样截图像素，确认网格和灯箱都显示原图。完整的 `test:browser` 包含依赖 Chrome 调试协议的手势用例，只适合 Chrome 或 Chromium。

`test:chromium` 在可移植测试的基础上增加列表、交互和虚拟网格测试。设置 `MATRIX_SOAK=1` 可把 2,000 张图片的滚动测试从 1 轮延长到 10 轮，共 240 次滚动。日志报告挂载卡片数和存活的图片 Blob URL 数量峰值。Chromium 还会通过弱引用抽样图片节点，在强制垃圾回收后检查已卸载的图片是否仍被持有。真机内存占用仍需单独测量。

`test:scale` 在 Node 中按每页 50 条追加 1 万和 5 万条模拟帖子，检查增量布局、窗口规模、历史快照隔离和锚点恢复。单个列表及两套布局的堆增量须低于 8 MiB 加每帖 1.5 KiB。另一个用例依次保存 6 份各 5 万帖的快照，检查仅保留最后两份且游标完整，堆增量低于 55 MiB。测试使用 Node 显式垃圾回收，未计入浏览器绘制和图片解码。耗时只用于同环境比较。

GitHub Actions 在推送普通分支和提交拉取请求时执行静态检查、核心测试、规模测试和双内核回归。分支推送在 Chromium 和 WebKit 各运行 10 轮长滚动测试。两个内核通过 `MATRIX_TEST_BUILD` 共用本次构建的 Pages 产物。CI 将核心覆盖率和构建体积写入任务摘要。工作流只读仓库，不执行部署。

在 `pnpm run build:app` 后运行 `pnpm run report:size` 查看构建体积。入口 HTML 直接引用的 JS 和 CSS 去重后按 gzip 合计不超过 55 KiB。`assets/` 下全部 JS、CSS 和 WebAssembly 合计不超过 205 KiB，含按需加载的模块。超过任一项时检查失败。

### 构建目标

| 命令 | 资源根路径 | 输出目录 |
| --- | --- | --- |
| `pnpm run build:app` | `/redditMatrix/` | `dist-pages/` |
| `pnpm run build:native` | `/` | `dist-native/` |

构建脚本检查入口 HTML 引用的脚本、样式、图标、清单，以及清单中的图标。路径错误、文件缺失或为空都会使构建失败。运行 `pnpm dev:preview` 可预览 Pages 产物。原有的 `dist/` 不参与构建和发布。

## 部署到 GitHub Pages

GitHub Pages 使用 `pages` 分支根目录。运行 `pnpm run deploy` 会发布到当前仓库的 `origin`。

脚本在检查和构建前记录远端 `pages` 分支的提交。通过静态检查和单元测试后，在独立临时目录生成 Pages 产物，添加 `404.html` 和 `.nojekyll`，再用 Chrome 测试这份产物。如果此时远端分支已变化，本次发布会中止。内容相同则跳过提交，其余情况基于原提交做普通快进推送。

## 原生移动端构建

仓库不跟踪平台工程。首次检出后先构建 Web 资源，按需创建尚不存在的平台。需要对应平台的 Android Studio 或 Xcode 环境。

```sh
pnpm run build:native
pnpm exec cap add android
pnpm exec cap add ios
```

之后用 `pnpm run build:android` 或 `pnpm run build:ios` 重新生成资源、同步并打开对应 IDE。`capacitor.config.json` 的 `webDir` 指向 `dist-native`。Chromium 和 WebKit 冒烟测试覆盖根路径下的页面启动和路由。构建仅生成 Web 资源，平台插件、签名和设备端行为仍需在模拟器或真机上验证。

当前保留 Capacitor 3。项目使用启动屏和存储插件。`@capacitor/storage` 在锁文件中标为已弃用。升级时需配套验证平台工程和插件版本，并用已有安装检查 `theme.v2`、`subreddits`、`covers` 和 `searches` 的读取、写回及重启恢复。移动端还需在真机上测量长滚动内存，检查后台恢复、旋转、缩放和返回。

## 注意事项

### 图片和缓存

瀑布流和灯箱都读取 `post.fullUrl ?? post.url`。图集的 `fullUrl` 指向原图，普通图片使用 `url`。客户端从原文件生成概览。

应用保留 Web App Manifest。旧版 `assets/sw.js` 仅负责注销自身，保留同源 CacheStorage 中的缓存。

### 排序和历史匹配

手动排序写入 `redditMatrix:sort:<小写版块名>:v2`，Top 时间范围写入 `redditMatrix:top-range:v2`。默认使用 Best 和今天。

历史匹配忽略大小写，依次返回完全匹配、前缀匹配、包含关键词、字符按顺序出现的结果。同一组内保持历史列表顺序，输入关键词时最多显示 20 条。

### 滚动与定位

- 按宽高比将图片放入当前最短的列，用二分查找确定视口附近的卡片。卡片最小高度为 48 像素，极宽图片完整显示，多选标记也能放在卡片内。
- 同一帧内的滚动、窗口变化和图片加载合并处理。图片尺寸已知时只需重新计算显示和预取范围，不触发翻页。仅视口高度变化时复用列布局。隐藏页面会取消待处理帧和滚动预测，暂停网格和灯箱自动翻页。
- 远处的组件会卸载。键盘焦点前后的卡片会保留，让 Tab 和 Shift+Tab 可以跨列浏览。窗口宽度变化时保留原卡片的焦点。
- 常规滚动保留上方 1 屏和下方 3 屏的图片，下方预取原文件至第 5 屏。快速滑动时按方向调整预取范围。仍在预取范围内的图片只更新排队优先级，预取失败后等到卡片需要显示或重新进入预取范围时才重试。
- 跳跃按钮最多跨 6 屏，只使用本地列表。缓冲不足时等待用户再次点击。跳跃后，图片加载带来的滚动位置变化不会触发翻页。
- 关闭灯箱时恢复目标卡片的焦点。如果邻图稍后才得到真实尺寸，网格会补偿重排造成的偏移，直到用户再次操作。

### 超大原图

网格中长边超过 2048 或总像素超过 300 万的图片会尝试生成适配列宽和屏幕像素比的概览。可分块读取的顺序编码 JPEG 通过 Worker 采样。放大后按可见区域分条解码，每条及最终细节画布分别限制在 4194304 像素以内。分块解码器最多读取 48 MiB 的原文件。

渐进式 JPEG 等浏览器解码路径串行生成概览。单张网格卡片直接使用缓存画布。放大时优先复用仍在缓存的原文件，浏览器无法解码时回退到原图地址。卡片批量卸载后统一核对图片订阅和清理缓存。切到后台时清理空闲缓存，关闭或缩小灯箱后释放细节画面。

触屏设备最多同时下载 2 个原文件，其他设备最多同时下载 3 个。图片准备任务和下载任务占满相应并发额度时，暂停发起屏外下载，任务结束后重新按当前优先级排队。可见图片和灯箱仍可使用空闲下载位。空闲缓存最多保留 48 项，预算分别为 24 和 64 MiB。网格活动画面的像素预算折合约 96 和 192 MiB，超过预算时优先保留可见图和跳跃落点。浏览器自身的解码、压缩文件、灯箱和 GPU 还会占用额外内存。

解码器随静态站点发布。修改 C 源码后可用 `native/jpeg/build.sh` 重建 WebAssembly 文件。This software is based in part on the work of the Independent JPEG Group.
