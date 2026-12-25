# 验收与审查

日常改动从场景表选受影响的行，走通主路径，再试右边的中断情况。能自动测的以测试为准，这里只写入口和需要人看的部分。行为规定见[交互约定](UX.md)。

## 场景表

| 场景 | 主路径 | 中断或反例 | 自动化入口 |
| --- | --- | --- | --- |
| A1 首页到版块 | 手机输入 space，进入网格，看首图，再返回 | 切排序后点刷新并模拟失败。发现列表延迟或失败 | [首页](../tests/browser/feed.test.mjs)、[列表](../tests/browser/listing.test.mjs)、[刷新](../tests/browser/interactions.test.mjs) |
| A1 刷新途中继续浏览 | 点刷新，响应前分别搜索、多选、打开灯箱换帖 | 旧响应到达后，焦点、输入、已选图片和当前帖都不变 | [刷新中断](../tests/browser/navigation.test.mjs)、[请求归属](../tests/state.test.mjs) |
| A2 快速浏览 | 连续滚动、急停、反向、点图 | 等待下一页时点跳跃，不多拉一页，也不补跳 | [长滚动与跳跃](../tests/browser/portable.test.mjs)、[规模](../tests/feed-scale.test.mjs) |
| A3 灯箱进出 | 开图、换帖、关闭，卡片可见、有焦点、高亮 | 邻图尺寸迟到。打开途中取消，不能晚弹出 | [网格](../tests/browser/grid.test.mjs)、[导航](../tests/browser/navigation.test.mjs) |
| A4 连续图集 | 换到第二张，换帖再回，关闭重开 | 末帖翻页失败后反复横滑。复制时补入新图 | [图集与手势](../tests/browser/portable.test.mjs)、[帖子索引](../tests/viewer.test.mjs) |
| A5 大图细节 | 横竖屏看大图，缩放、1:1、平移、缩回、换图 | 第二次按住下拖后取消，再上滑换帖。切后台再回 | [单指缩放](../tests/browser/portable.test.mjs)、[大图](../tests/browser/resilience.test.mjs)、[回退](../tests/photo-fallback.test.mjs) |
| A6 视频播放 | 拖动、换帖、清屏、长按倍速，图片与视频来回滑 | 连拖两次让旧帧晚到。片尾松手、取消拖动。拒绝有声播放 | [帧时序](../tests/seek-frame.test.mjs)、[拖动](../tests/video-scrub.test.mjs)、[浏览器](../tests/browser/portable.test.mjs) |
| A7 弱网 | 依次模拟失败、重复页、空页 | 重排、跳跃、横滑不重试，上滑只重试一次 | [翻页](../tests/browser/portable.test.mjs)、[离线](../tests/browser/resilience.test.mjs)、[超时](../tests/browser/web.test.mjs) |
| A8 返回与恢复 | 首页 → 网格 → 图集第二张 → 两次后退 → 两次前进 → 下一帖 → 关闭，全程只请求一次列表 | 动画未完就反向。搜索打开时后退。存储失败和双标签编辑 | [连续路径](../tests/browser/portable.test.mjs)、[历史](../tests/browser/navigation.test.mjs)、[存储](../tests/browser/web.test.mjs) |
| 控件外观 | 按压、滑出、快速反向、键盘折返 | 增强对比度、减少动效、横竖屏、两个标签页同时打开 | [控件](../tests/browser/controls.test.mjs) |

## 运行测试

| 时机 | 跑什么 |
| --- | --- |
| 平时改动 | 单元测试，加场景表里相关的 WebKit 用例 |
| 部署 | `pnpm run deploy` 自带检查，每个浏览器用例跑一次，不用先跑审查 |
| 推送到 GitHub | Linux 跑 Chromium，macOS 跑 WebKit |
| 每周或较大改动 | `pnpm run review`，两个浏览器全跑，长滚动 10 轮 |

先记录改前的表现，修复后用同一操作重跑，同时核对请求次数和资源等副作用。延迟用模拟响应控制，少用固定等待。

```sh
# 只跑相关用例，默认使用临时构建
MATRIX_BROWSER=webkit node --test --test-name-pattern='touch journey|touch gallery' tests/browser/portable.test.mjs

# 完整自动检查
pnpm run review
```

- 沿用已有构建时，确认 `MATRIX_TEST_BUILD` 指向本次源码的产物。
- 用例只在 GitHub Actions 或发布时失败，本机却通过，多半是机器慢。先看摘要里的“失败的用例”，再加 `MATRIX_JANK=30` 重跑它，让每帧多占 30 毫秒。单纯占满 CPU 重现不了。
- 断言不要依赖机器快慢：等确定的状态，不要趁动画或延时没结束去检查。
- 涉及列表解析时，按 [Surge 说明](SURGE.md) 确认来源，再设置 `MATRIX_PARSER`。没有设置时相关用例会跳过，要在结果里说明。

灯箱的预取和测量容易改坏，先跑下面这些用例。用测试名在 `tests` 里搜索即可找到。

| 改动 | 用例 |
| --- | --- |
| 图片与视频来回滑 | `a mixed album and video round trip`、`mixed feed prepares a video across two photos` |
| 视频预取与让位 | `on a slow network every swipe finds the next clips`、`a starved current video defers predictions`、`a second swipe takes over a pending prediction`、`cancelling a reverse drag preserves` |
| 封面与首帧交接 | `a delayed video cover survives release`、`late frames cannot clear a newer cover`、`an animated video swipe counts visible waiting` |
| 图集预取与缓存 | `touch gallery downloads five ahead`、`the next warmed JPEG reaches 1:1`、`a promoted gallery neighbour retains` |
| 1:1 平移 | `reversing a diagonal 1:1 pan`、`a diagonal pan without a JPEG row index`、`EXIF rotation survives JPEG pans` |
| 换帖测量 | `the feed controls measurement`、`measurement stays compact`、`ordinary lightbox skips measurement code` |

## 需要人看的部分

自动测试看不出手感、闪烁和真实的玻璃效果。桌面 WebKit 不能代替 iPhone Safari：它几乎不呈现 `backdrop-filter` 模糊。

真机测试时固定机型、系统、网络、方向和素材，先做一次，再连续重复。录屏标出首个异常动作。只用 https 页面，局域网用 `pnpm run dev:lan`，原因见[真机测量](BASELINE.md#真机测量)。

**手势与画面**

- 在至少 11 张的图集里快速横滑三张、反向一张，再连续上滑换帖，看有没有旧图闪回。
- 上滑进视频时先取消一次再换帖，看离场画面、首帧和声音是否连续。
- 单图右滑返回，轻甩和拖过半屏各试一次。图片应从松手处直接收回，不在屏幕边缘停顿。
- 超大图放到 1:1 后横移超过一屏，再到底部和顶部，看细线有无接缝，缩回时有无旧画面闪回。
- 下滑网格让地址栏收起，再分别打开图片和视频，换几帖、放大平移后关闭。地址栏应一直收起，网格停在原处。再点一次状态栏，背景不应跑到顶部。
- 留意边缘返回、误触、发热，以及切后台后页面是否重载。

**控件**

- 把密集星点、插画和高饱和色块滚到顶栏与右下工具下方，深浅色都看。文字应清楚，边缘弯曲自然，最通透时没有连续白圈。
- 排序滑块切换时只看到一个滑块，接近目标时鼓起再落下，不跳动、不被裁平。
- 灯箱里打开更多菜单，旋转屏幕再转回，工具背后不残留旧图。
- 点返回、更多、播放和清屏按钮可见边缘外约 4px，应照常触发。在杂乱照片上确认 36px 按钮仍好找。
- 长按倍速并下滑锁定，「2x」和锁图标完整可见，消失后简报回到原位。
- iPhone Safari 开声播放人声，扬声器和蓝牙耳机各录一次。长按 2×、松手、选 1.5× 再回 1×，听够 3 秒再换速。画面不退，进度不停，声音不断、不重叠、不变调。静音再做一遍。
- 打开视频立刻长按，快速松手、连按、改速，以最后一次为准。开测量后换到下一条视频，看报告里的声音准备耗时、降级原因和硬跳次数。未备好可短暂断音，备好后再变速应连续。
- 改动开声或后台下载后，开声连续下滑 8 条视频，每条停 1.5–4 秒，慢网也走一遍。起播不应比改动前慢，用报告里的视频首帧对比。
- 接管后拖动、取消、暂停再播，听一次循环接缝。锁速后上下换帖，经过图片再回视频，旧帖不漏声，新帖能出声。关声再开也要有声。
- 拨到静音键开启再试听。锁屏解锁、接听来电再返回，恢复播放后确认有声、音画同步。
- 用 320px 窄屏、放大字号和横屏安全区检查文字是否被裁。
- 从主屏幕打开，再用 Safari 横屏，逐页看首页、设置、网格、搜索和灯箱，按钮和文字不被刘海或底部横条挡住。浅色模式下打开灯箱，看状态栏那一条会不会留浅色。

无法接触真机时，把这些列为未验证。DOM、堆内存和对象 URL 数量不能证明真机内存安全。

## 完整审查

用于每周检查或较大改动，目的是发现用户会遇到的退化，以及测试没覆盖的操作组合。**审查只读**：可以生成报告和临时构建，不改源码和配置，不切换分支、提交、部署或对外发消息。

交给 Agent 时可直接使用：

> 在当前仓库按 AGENTS.md 和 docs/ACCEPTANCE.md 的“完整审查”做一次只读产品体验审查。对照最近一周的变化，运行 pnpm run review，核对 A1–A8，并额外验证一条容易遗漏的连续操作。只使用本地模拟数据。报告能复现的问题、影响、证据和未验范围。定期任务只在出现新问题、显著变化、执行失败或需要产品决定时提醒。

1. **定范围。** 看 `git status` 和最近一周的提交，区分已提交和未提交的改动。
2. **定预期。** 从用户动作出发，写出想改善什么、必须保留什么，再加一个相反操作。
3. **跑检查。** `pnpm run review` 的结果在 `reports/review.md`，每次覆盖。核对时间和提交号，别引用旧报告。构建失败时，依赖产物的步骤会跳过。
4. **逐项核对 A1–A8。** 分清测试已验证、另行复现、仅从代码推断和待真机验证。不能用“全部通过”代替逐项判断。
5. **多试一步。** 在最近改动影响最大的地方，做一次中断、取消、反向或旧响应晚到。
6. **复核异常。** 用最小用例重跑，记录出现次数和总次数。性能只在相同环境下比较，单次波动不下结论，方法见[测量说明](BASELINE.md)。

报告先写影响最大的问题：发生条件、最短操作、预期与实际、影响、复现次数、证据和建议补的测试。没有新问题就简短说明。报告和录屏不提交到仓库。

[GitHub Actions](../.github/workflows/tests.yml) 在推送和拉取请求时把同一命令分到 Linux（Chromium）和 macOS（WebKit）运行。每周五上海时间 10 点的定时检查和手动触发，都要等工作流进入默认分支才生效。

## 代码审查

较大的改动在提交前另做一次，自动检查通过不等于审查过代码。

- **独立审查。** 让没参与实现的人或 Agent 看完整改动，只给范围和预期，不透露已有结论。
- **先复现再修。** 在 Chromium 和 WebKit 上逐条验证，并对照改前的构建，分清新问题和旧问题。
- **新测试要先失败。** 失败原因必须就是要修的问题。
- **故意改坏一行。** 确认测试能发现。检查截图像素或实际位置，不只看样式计算值。
- **交替测性能。** 新旧构建在同一台机器上轮流跑。WebKit 不支持 `longtask`，结果为 0 不代表流畅，改看帧间隔。

结论写进对应文档和测试，这里只留方法。
