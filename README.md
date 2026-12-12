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
| `src/pages/r/[subreddit].svelte` | 按版块、搜索词、排序和时间范围创建列表，协调导航和刷新 |
| `src/store/listing.ts` | 管理请求、取消、去重、游标、重试和结束状态 |
| `src/store/feedHistory.ts` | 管理列表和灯箱的历史条目，保存滚动锚点、偏移和已知图片尺寸 |
| `src/store/feed.ts`、`selection.ts` | 向布局内的导航栏、浮动按钮和卡片提供操作接口，按图片 ID 维护选择 |
| `src/store/persistence.ts`、`user.ts` | 读取并校验用户偏好，合并读取期间的修改，按先后顺序写入 |
| `src/utils/api.ts` | 读取 JSON 列表，展开图集并提取帖子元数据 |
| `src/utils/photo/window.ts`、`src/utils/feed/` | 瀑布流几何布局、可见范围、图片加载优先级、跳跃和返回定位 |
| `src/components/Grid.svelte`、`Card.svelte` | 挂载附近卡片，按原图地址加载图片，报告真实尺寸和用户操作 |
| `src/components/Lightbox.svelte`、`src/utils/viewer/` | 全屏预览、触摸与滚轮、缩放、快捷键、焦点和进出动画 |
| `VideoPlayer.svelte`、`VideoTimeline.svelte` | 播放状态、拖动进度和画面同步 |
| `src/utils/search.ts` | 只匹配本地搜索历史，空输入显示完整历史 |

### 列表和导航

- 每次只请求一页。切换数据来源会中止旧请求。即使旧请求稍后返回，也无法改写当前列表。
- 只有空数组表示结束。请求失败时保留游标，整页重复时按最后一条帖子的 `postName` 更新游标。两种情况都等待新的滑动手势或灯箱末尾翻页，布局变化不会重试。
- 再次点击当前排序会刷新第一页。等待时保留原列表，成功后替换，失败后仍可从原游标继续翻页。
- 浏览器历史只记录条目标识与灯箱中的图片 ID。最近 6 次访问的列表和锚点保留在内存中。返回时优先恢复图片相对视口的位置，找不到时使用原滚动位置。
- 多选按图片 ID 保存，按列表顺序复制。卡片卸载不影响已选项目。切换列表或刷新成功才重置选择。
- 读取存储失败时，新操作暂存在内存中，后续修改会触发重读。读到旧数据后合并修改并串行写入。若始终不能读取，关闭页面后未保存的修改会丢失。

## 技术栈

Svelte 4、TypeScript、Routify 2、Vite 5、Sass 和 Capacitor 3。图标来自 `unplugin-icons` 和 `@iconify-json/mdi`。JPEG 局部解码器使用独立的 Worker 和随仓库提供的 WebAssembly 文件。

## 本地开发

建议使用 Node.js 22 或更高版本及 pnpm。浏览器测试默认使用本机 Google Chrome，也可以安装 Playwright 的浏览器内核。

```sh
pnpm install --frozen-lockfile
pnpm dev:start
```

开发服务器默认地址为 `http://localhost:5173/`。前端读取 JSON，实际列表依赖单独维护的 Surge 脚本。构建、单元测试和使用模拟数据的浏览器测试均可独立进行。

### 检查与测试

```sh
pnpm validate
pnpm test
pnpm run test:browser
```

`validate` 生成路由并检查 Svelte 和 TypeScript。`test` 覆盖列表状态、存储、图片解码、手势和构建资源检查。未设置 `MATRIX_PARSER` 时跳过外部解析器用例。浏览器测试默认在临时目录构建，使用独立浏览器会话和模拟数据。

#### 跨浏览器回归

```sh
pnpm exec playwright-core install chromium-headless-shell webkit
pnpm run test:core
MATRIX_BROWSER=chromium pnpm run test:portable
MATRIX_BROWSER=webkit pnpm run test:portable
```

`test:core` 检查列表、存储、图片、手势和构建发布逻辑。`test:portable` 用同一批模拟数据检查翻页重试、灯箱、跳跃、多选、滚动和原生构建入口。它还会在 390px 和 900px 宽的窗口中检查网格间距，并采样截图像素，确认网格和灯箱都显示原图。完整的 `test:browser` 包含依赖 Chrome 调试协议的手势用例，只适合 Chrome 或 Chromium。

设置 `MATRIX_SOAK=1` 可把 2,000 张图片的滚动测试从 1 轮延长到 10 轮，共 240 次滚动。日志报告挂载卡片数和存活的图片 Blob URL 数量峰值。它们用于发现资源积累，真机内存占用仍需单独测量。

GitHub Actions 在推送普通分支和提交拉取请求时执行静态检查、核心测试和两种内核的回归测试。两个内核通过 `MATRIX_TEST_BUILD` 共用本次构建的 Pages 产物，工作流只读仓库，不执行部署。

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

之后用 `pnpm run build:android` 或 `pnpm run build:ios` 重新生成资源、同步并打开对应 IDE。`capacitor.config.json` 的 `webDir` 指向 `dist-native`。Chrome 冒烟测试覆盖根路径下的页面启动和路由，平台插件、签名和设备端行为仍需在模拟器或真机上验证。

## 注意事项

### 图片和缓存

瀑布流和灯箱都读取 `post.fullUrl ?? post.url`。图集的 `fullUrl` 指向原图，普通图片使用 `url`。客户端从原文件生成概览。

应用保留 Web App Manifest。旧版 `assets/sw.js` 仅负责注销自身，保留同源 CacheStorage 中的缓存。

### 排序和历史匹配

手动排序写入 `redditMatrix:sort:<小写版块名>:v2`，Top 时间范围写入 `redditMatrix:top-range:v2`。默认使用 Best 和今天。

历史匹配忽略大小写，依次返回完全匹配、前缀匹配、包含关键词、字符按顺序出现的结果。同一组内保持历史列表顺序，输入关键词时最多显示 20 条。

### 滚动与定位

- 按宽高比将图片放入当前最短的列，用二分查找确定视口附近的卡片。卡片最小高度为 48 像素，极宽图片完整显示，多选标记也能放在卡片内。
- 远处的组件会卸载。键盘焦点前后的卡片会保留，让 Tab 和 Shift+Tab 可以跨列浏览。窗口宽度变化时保留原卡片的焦点。
- 常规滚动保留上方 1 屏和下方 3 屏的图片，下方预取原文件至第 5 屏。快速滑动时按方向调整预热范围。
- 跳跃按钮最多跨 6 屏，只使用本地列表。缓冲不足时等待用户再次点击。跳跃后，图片加载带来的滚动位置变化不会触发翻页。
- 关闭灯箱时恢复目标卡片的焦点。如果邻图稍后才得到真实尺寸，网格会补偿重排造成的偏移，直到用户再次操作。

### 超大原图

网格中长边超过 2048 或总像素超过 300 万的图片会尝试生成适配列宽和屏幕像素比的概览。可分块读取的顺序编码 JPEG 通过 Worker 采样。放大后按可见区域分条解码，每条及最终细节画布分别限制在 4194304 像素以内。分块解码器最多读取 48 MiB 的原文件。

渐进式 JPEG 等浏览器解码路径串行生成概览。单张网格卡片直接使用缓存画布。切到后台时清理空闲缓存，关闭或缩小灯箱后释放细节画面。

触屏设备最多同时下载 2 个原文件，其他设备最多同时下载 3 个。空闲缓存预算分别为 24 和 64 MiB。网格活动画面的像素预算折合约 96 和 192 MiB，超过预算时优先保留可见图和跳跃落点。浏览器自身的解码、压缩文件、灯箱和 GPU 还会占用额外内存。

解码器随静态站点发布。修改 C 源码后可用 `native/jpeg/build.sh` 重建 WebAssembly 文件。This software is based in part on the work of the Independent JPEG Group.
