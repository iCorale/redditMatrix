# Reddit Matrix

一个以瀑布流图片墙形式浏览 Reddit 图片版块（subreddit）的应用，同时支持 Web（GitHub Pages）和原生移动端（iOS / Android via Capacitor）。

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
| **图片瀑布流** | 使用 `@appnest/masonry-layout` 实现自适应多列瀑布流布局 |
| **五种排序** | Best / Hot / New / Top / Rising，切换时自动重载；点击已选中的 Tab 触发刷新；排序偏好通过 `localStorage` 按版块持久化 |
| **Lightbox 全屏预览** | 点击图片全屏显示原始分辨率；支持键盘左右切换；点击外部或按 Esc 关闭 |
| **视频灯箱** | 版块灯箱里的视频使用固定在底部的进度条。按住左右拖动时大画面跟着走，上移后横拖可精调，松手精确跳转，拖动时按 Esc 取消。进度条获得焦点后，方向键调整 1 秒，配合 Shift 调整 5 秒。 |
| **Lightbox 图片缩放** | 右上角放大镜（Z）以视野中心为准，第一次放大到适屏的 2.5 倍，之后每点一次放大到当前的 2 倍，最多到 1:1。点「1:1」可直接按原始大小查看，一个原图像素对应一个屏幕物理像素。到达 1:1 后点减号返回全图。手机单击显示或隐藏工具栏，双击在触点放大到适屏的 2.5 倍，放大时双击返回全图。支持双指缩放和拖动。桌面端点击图片放大，可滚动平移，再次点击或按 Esc 缩小。 |
| **Lightbox 内无限预加载** | 浏览至距末尾 3 张时自动后台加载下一批，无需退出 Lightbox；最后一张时右箭头变为 loading spinner |
| **关闭 Lightbox 自动定位** | 关闭后页面平滑滚动至最后查看的图片并高亮轮廓；距离近时 ease-in-out 缓动，距离远时瞬间跳转 + 轮廓环闪烁 |
| **Redgifs 内容支持** | 识别 `redgifs.com` 链接，瀑布流展示缩略图（标注播放图标）。灯箱拿到视频文件后用底部进度条播放，否则嵌入 iframe |
| **多图 Gallery 支持** | Reddit 多图帖子展开为独立卡片，Lightbox 内可左右切换 |
| **继续加载** | 已摆开的卡片接近用完时再向 Reddit 要下一页；同一时间只有一个请求。新帖先去重再追加 |
| **滚动快捷按钮** | 在版块页一次跳过大约 6 屏。本地内容不够时停住等待，不会自己跳。靠近顶部时向上变为回到顶部；列表真正结束时，再向下会到末尾并变成回到顶部 |
| **版块搜索** | 支持在指定 subreddit 内关键词搜索 |
| **最近浏览** | 成功读到帖子的版块会移到最前。静态头像保存在本机，删除记录时一并清理，支持撤销。 |
| **首页筛选** | 输入版块名或 Reddit 版块、帖子链接即可筛选「最近」与「发现」，返回首页时保留输入。 |
| **模糊搜索** | 版块名称模糊补全，由 Rust 编译的 WASM 模块提供，运行在 Web Worker 中 |
| **PWA 安装支持** | 可安装到桌面/手机主屏幕（通过 Web App Manifest，无 Service Worker） |
| **Chrome 扩展** | 在已登录的 Chrome 里读取版块列表，页面本身不连 Cloudflare |
| **深色/浅色主题** | 自动跟随系统 `prefers-color-scheme` |
| **原生移动端** | 通过 Capacitor 封装为 iOS / Android 应用 |

---

### 视频灯箱

版块灯箱播放视频时用同一套进度条。帖子地址是 MP4 或 WebM 直链时直接播放，Redgifs 解析出视频文件后也走这一套。拖动时大画面跟着手指更新，松手后再精确跳到松开的时间。

## 项目架构

```
redditMatrix/
├── src/
│   ├── pages/                   # @roxi/routify 文件路由
│   │   ├── index.svelte         # 首页：版块列表管理
│   │   ├── settings.svelte      # 设置页
│   │   ├── _layout.svelte       # 全局布局
│   │   ├── _fallback.svelte     # 404 页面
│   │   └── r/
│   │       └── [subreddit].svelte  # 子版块图片墙页面（核心页面）
│   │
│   ├── components/
│   │   ├── Card.svelte          # 单张图片卡片（含长按选择、播放角标）
│   │   ├── Grid.svelte          # 瀑布流网格，集成 Lightbox 与预加载逻辑
│   │   ├── Lightbox.svelte      # 全屏大图预览（缩放/平移/Redgifs iframe）
│   │   ├── ScrollButton.svelte  # 浮动按钮：按屏跳过一段，或回到顶部
│   │   ├── List.svelte          # 最近浏览的版块与头像
│   │   ├── CancellableList.svelte
│   │   ├── Results.svelte       # 搜索结果展示
│   │   └── navbar/
│   │       ├── HomeNav.svelte       # 首页导航栏
│   │       ├── SubredditNav.svelte  # 子版块导航栏（含排序 Tabs）
│   │       ├── InputNav.svelte      # 搜索输入导航栏
│   │       └── SelectionNav.svelte  # 多选操作导航栏
│   │
│   ├── store/
│   │   └── app.ts               # 全局 Svelte Store（posts, mode, sort, query, refreshSignal）
│   │
│   ├── utils/
│   │   ├── api.ts               # 把列表请求交给 Chrome 扩展
│   │   ├── avatar.ts            # 取得版块头像并生成本地静态缩略图
│   │   ├── actions.ts           # 自定义 Svelte Action（longpress）
│   │   └── TabsTransition.svelte
│   │
│   ├── App.svelte               # 应用根组件（Routify 路由入口）
│   ├── main.ts                  # 应用挂载入口
│   ├── global.scss              # 全局样式 + CSS 自定义属性（主题变量）
│   └── variables.scss           # SCSS 变量定义
│
├── fuzzy_complete/              # Rust crate，编译为 WASM
│   └── src/lib.rs               # 模糊搜索逻辑（wasm-bindgen）
│
├── extension/                   # Chrome 扩展：在本机浏览器里读取 Reddit
├── assets/                      # 静态资源（图标、Web App Manifest 等）
├── vite.config.ts               # Vite 构建配置
├── tsconfig.json                # TypeScript 配置
├── capacitor.config.json        # Capacitor 原生配置
├── deploy.sh                    # GitHub Pages 一键部署脚本
└── package.json
```

### 数据流

```
用户访问 /r/[subreddit]
    │
    ▼
[subreddit].svelte
    │  调用 handleNeedMore() → getPosts(subreddit, query, cursor, sort)
    ▼
src/utils/api.ts  ── redditGet()
    │
    │  请求发往 www.reddit.com 的列表地址。
    │  Chrome 扩展拦下这个请求，用当前浏览器的登录状态去读版块页面。
    │
    ▼
Chrome 扩展 ── extension/
    │
    ▼
Reddit 网页 → 扩展整理成 JSON
    │
    ▼
extractPosts()
    ├── 普通帖子   → 返回 1 个 Post { id, title, url, fullUrl? }
    ├── Gallery   → 展开为 N 个 Post（每张图独立卡片）
    └── Redgifs   → 返回 Post { url（缩略图）, embedUrl（iframe src）}
    │
    ▼
posts[] store
    │
    ▼
Grid.svelte → Card.svelte × N
    │              │ on:view（打开 Lightbox）
    │              │ on:needMore（Lightbox 接近末尾，触发后台预加载）
    ▼              ▼
接近已摆开内容的末尾时         Lightbox.svelte
Grid 派发 needMore            ├── 图片：fullUrl → url fallback
                             ├── Redgifs：<iframe embedUrl>
                             └── 关闭 → Grid.closeLightbox()
                                          → 平滑滚动 + 轮廓高亮定位
```

---

## 技术栈

| 类别 | 技术 | 版本 |
|------|------|------|
| 前端框架 | Svelte | ^4.2 |
| 构建工具 | Vite | ^5.4 |
| 语言 | TypeScript | ^5.8 |
| 路由 | @roxi/routify | ^2.18 |
| UI 组件 | Material Web Components (MWC) | ^0.25 |
| 图标 | unplugin-icons + @iconify-json/mdi | — |
| 样式 | Sass/SCSS (modern-compiler API) | ^1.99 |
| 瀑布流 | @appnest/masonry-layout | ^2.0 |
| 模糊搜索 | Rust → WASM (wasm-pack) + Comlink Web Worker | — |
| 列表读取 | Chrome 扩展（extension/） | MV3 |
| 原生移动端 | Capacitor | ^3.2 |

---

## 本地开发

### 环境准备

- Node.js ≥ 18
- pnpm ≥ 9
- Rust + wasm-pack（模糊搜索 WASM 模块需要）
- Chrome，并加载 `extension/` 里的扩展

```bash
# 安装 wasm-pack（如未安装）
curl https://rustwasm.github.io/wasm-pack/installer/init.sh -sSf | sh
```

### 步骤

```bash
# 1. 安装依赖
pnpm install

# 2. 编译 Rust WASM 模块（仅首次或修改 fuzzy_complete 后需要）
wasm-pack build ./fuzzy_complete --target web

# 3. 启动开发服务器
pnpm dev:start
```

开发服务器运行于 `http://localhost:5173`。在 `chrome://extensions` 加载 `extension/` 目录，并在这个 Chrome 里登录 Reddit。

### 预览构建产物

```bash
pnpm build:app   # 构建
pnpm dev:preview # 启动预览服务器（http://localhost:4173）
```

### 代码检查

```bash
pnpm validate     # 生成路由并检查 Svelte 与 TypeScript
pnpm test         # 单元测试和 JPEG WebAssembly 解码测试
pnpm test:browser # 在独立的 Chrome 会话中测试生产构建
```

运行浏览器测试需要 Node.js 20 或更高版本、本机安装的 Google Chrome 和预编译的模糊搜索模块。测试在临时目录构建页面，使用模拟列表和图片，不需要登录 Reddit，也不会覆盖 `dist/`。

---

## 部署到 GitHub Pages

项目通过 `deploy.sh` 脚本实现一键部署，原理是将 `dist/` 目录作为独立 Git 仓库强制推送到 `pages` 分支。

```bash
pnpm deploy
```

脚本执行的步骤：
1. 删除旧的 `dist/` 目录
2. 执行 `pnpm build:app`（routify 生成路由 + vite 构建）
3. 复制 `index.html` → `404.html`（SPA 路由 fallback）
4. 创建 `.nojekyll`（禁用 GitHub Jekyll 处理）
5. 在 `dist/` 内初始化 git，强制推送到 `pages` 分支

GitHub Pages 需配置为使用 `pages` 分支的根目录。

---

## 原生移动端构建

```bash
# Android
pnpm build:android   # 构建 Web + 同步 Capacitor + 打开 Android Studio

# iOS
pnpm build:ios       # 构建 Web + 同步 Capacitor + 打开 Xcode
```

---

## 注意事项

### 1. Chrome 扩展

列表不经过服务器。页面去请求 `www.reddit.com` 的列表地址时，`extension/` 里的 Chrome 扩展会拦下请求，用这个 Chrome 已经登录的 Reddit 会话去读版块页面，再把结果交回页面。

在 `chrome://extensions` 打开开发者模式，加载 `extension/` 目录。扩展需要允许访问 `reddit.com` 和本站。无痕窗口要单独勾选“在无痕模式下启用”。

登录状态在普通窗口的 Reddit Cookie 里，名称是 `reddit_session` 和 `token_v2`。扩展的后台脚本读取的是这份普通窗口的 Cookie。

### 2. Service Worker 说明

项目**不使用** Service Worker。iOS Safari 存在一个已知 bug：当 origin 下有任何 SW 注册时，跨域 iframe 内的 302 重定向会导致父页面整体重载。由于 App 核心功能（Reddit API、redgifs 视频）均需在线，SW 的离线缓存价值有限。PWA 安装能力通过静态 Web App Manifest 保留。

### 3. WASM 模块必须预编译

项目包含一个 Rust 编写的模糊搜索模块 (`fuzzy_complete`)，首次克隆后**必须手动编译**，否则 Vite 启动会报错：

```bash
wasm-pack build ./fuzzy_complete --target web
```

编译产物位于 `fuzzy_complete/pkg/`，已添加到 `.gitignore`，不随源码提交。

### 4. 图片 URL 的两层结构

瀑布流与灯箱都读取 `post.fullUrl ?? post.url`。Gallery 的 `fullUrl` 指向原图，普通单图帖直接使用 `url`。概览由客户端从原文件生成。重新浏览时，最近 48 张图片可临时显示从已加载画面生成的 16 × 16 占位，直到图片就绪。

### 5. ESM 模块类型

`package.json` 中设置了 `"type": "module"`，整个项目以 ESM 运行。Vite 5 及其插件都是 ESM-only，**不可删除**此字段。

### 6. Capacitor 版本锁定

Capacitor 依赖锁定在 v3（`^3.2.5`）。升级至 v4/v5 需要同步修改 `capacitor.config.json`、原生平台配置，以及可能的插件 API 变更，需谨慎操作。

### 7. Sass 现代编译器 API

`vite.config.ts` 中配置了 `css.preprocessorOptions.scss.api: 'modern-compiler'`，以消除 Sass 的 Legacy API 弃用警告。若降级 Sass 版本（< 1.45），需移除此配置。

### 8. 过滤的内容类型

`api.ts` 中自动过滤以下非图片内容：

- 纯文字帖子（`is_self`）
- 指向自身版块评论页的链接
- 视频链接（`v.redd.it`、`youtu.be`、`.gifv`）
- 特定图床（`gfycat.com`、`macdesktops.com`）
- Gallery 索引页（`reddit.com/gallery/...` 未展开的链接）

### 9. 排序持久化机制

每个 subreddit 的排序偏好独立存储在 `localStorage`，key 格式为 `redditMatrix:sort:<subreddit>`。切换版块时自动恢复上次使用的排序方式。

点击**已选中的排序 Tab** 会递增 `refreshSignal` store，触发 `[subreddit].svelte` 中的 `identifier` 变化，清空当前帖子并从第一页重新加载。

### 10. Lightbox 预加载与无限浏览

瀑布流和灯箱共用一个列表请求入口。灯箱接近最后 3 张时预取一页。只有停在最后一张、请求仍在进行且列表未结束时，右箭头才显示加载状态。

只有空数组表示结束。请求失败或整页都是重复图片时，等待下一次滚轮、触摸滑动或灯箱向后翻页。游标取最近一次成功返回的最后一条帖子的 `postName`。

### 11. 滚动与定位

- 首批卡片完成定位就开始加载可见图片。布局变化后按列缓存位置，滚动时用二分查找定位附近的卡片。
- 常规滚动保留上方 1 屏和下方 3 屏的图片，下方预取原文件至第 5 屏。快速滑动时按方向调整预热范围，优先准备预计即将出现的画面。
- 跳跃按钮最多跨 6 屏，只用本地列表。缓冲不足时等待用户再次点击。路径完整时平滑移动，缺图时优先准备落点并跳过中间的空框。
- 关闭灯箱前先准备目标屏。浏览同一张图片时保留原滚动位置，换图后定位到对应卡片。

### 超大原图

网格中长边超过 2048 或总像素超过 300 万的图片会尝试生成适配列宽和屏幕像素比的概览。可分块读取的顺序编码 JPEG 通过 Worker 采样。放大后按可见区域分条解码，每条及最终细节画布分别限制在 4194304 像素以内。分块解码器最多读取 48 MiB 的原文件。

渐进式 JPEG 等浏览器解码路径串行生成概览。单张网格卡片直接使用缓存画布。切到后台时清理空闲缓存，关闭或缩小灯箱后释放细节画面。

触屏设备最多同时下载 2 个原文件，其他设备最多同时下载 3 个。空闲缓存预算分别为 24 和 64 MiB。网格活动画面的像素预算折合约 96 和 192 MiB，超过预算时优先保留可见图和跳跃落点。浏览器自身的解码、压缩文件、灯箱和 GPU 还会占用额外内存。

解码器随静态站点发布。修改 C 源码后可用 `native/jpeg/build.sh` 重建 WebAssembly 文件。This software is based in part on the work of the Independent JPEG Group.
