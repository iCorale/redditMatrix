# 验收与审查

日常改动先按用户动作选场景，走通主路径，再试中断或反向操作。跨场景时合并验证。行为规定见[交互约定](UX.md)。

## 任务索引

点击场景看用户预期，按编号在[决策记录](DECISIONS.md)查依据。代码链接给出排查起点，实际影响可能跨模块。执行 `pnpm run check:scene A4 A7 --list` 查看对应测试和内核，去掉 `--list` 运行。检查与发布通看 D20、D25，控件另看[设计规范](DESIGN.md)。

| 场景 | 相关决策 | 主要代码入口 |
| --- | --- | --- |
| [A1 首页与搜索](UX.md#a1-首页排序搜索和刷新) | D08、D11、D15、D17、D18、D21、D22、D23、D30、D32 | [首页](../src/pages/index.svelte)、[版块与刷新](../src/pages/r/%5Bsubreddit%5D.svelte)、[搜索](../src/utils/search.ts)、[外观](../src/pages/settings.svelte)、[测量](../src/store/diagnostics.svelte.ts) |
| [A2 滚动与跳跃](UX.md#a2-滚动与跳跃) | D01、D04、D09、D12、D16、D21、D22、D30 | [网格](../src/components/Grid.svelte)、[布局](../src/utils/photo/window.ts)、[滚动](../src/utils/feed/scroll.ts)、[跳跃](../src/store/jump.svelte.ts) |
| [A3 灯箱进出](UX.md#a3-打开与关闭灯箱) | D05、D06、D13、D14、D29、D30、D32 | [会话](../src/components/lightbox/session.svelte.ts)、[开图等待](../src/components/lightbox/openingInput.ts)、[灯箱](../src/components/Lightbox.svelte)、[工具栏](../src/components/lightbox/ViewerToolbar.svelte)、[返回](../src/utils/feed/return.ts) |
| [A4 图集与换帖](UX.md#a4-图集与换帖) | D05、D09、D12、D13、D14、D16、D26、D30、D32 | [换帖](../src/utils/viewer/pager.svelte.ts)、[手势](../src/utils/viewer/touch.svelte.ts)、[帖子](../src/utils/viewer/posts.ts)、[交互控制器](../src/components/lightbox/controls.svelte.ts) |
| [A5 原图与缩放](UX.md#a5-原图与缩放) | D01、D02、D12、D14、D24、D30、D32 | [缩放](../src/utils/viewer/photoZoom.svelte.ts)、[节点](../src/components/lightbox/photoStage.svelte.ts)、[绘制](../src/components/PhotoDetail.svelte)、[解码](../src/utils/photo/decode.ts) |
| [A6 视频与输入焦点](UX.md#a6-视频与输入焦点) | D07、D12、D13、D21、D22、D24、D26、D27、D28、D30、D31、D32 | [来源](../src/components/lightbox/videoLookup.svelte.ts)、[交接](../src/components/lightbox/videoStage.svelte.ts)、[播放](../src/components/VideoPlayer.svelte)、[进度](../src/components/VideoTimeline.svelte)、[调度](../src/utils/viewer/mediaScheduler.ts)、[声音](../src/utils/viewer/soundtrack.ts) |
| [A7 翻页与弱网](UX.md#a7-翻页与弱网) | D03、D04、D15、D18 | [请求](../src/store/listing.svelte.ts)、[翻页](../src/utils/feed/paging.ts)、[重试](../src/utils/feed/retry.ts) |
| [A8 返回与恢复](UX.md#a8-前进后退与恢复) | D06、D08、D09、D10、D17、D19、D32 | [历史](../src/utils/history.ts)、[访问](../src/store/visits.ts)、[存储](../src/store/persistence.ts) |

## 场景表

| 场景 | 主路径 | 中断或反例 | 自动化入口 |
| --- | --- | --- | --- |
| A1 首页到版块 | 手机输入 space，进入网格，看首图，再返回 | 切排序后点刷新并模拟失败。发现列表延迟或失败 | [首页](../tests/browser/feed.test.mjs)、[列表](../tests/browser/listing.test.mjs)、[刷新](../tests/browser/interactions.test.mjs) |
| A1 刷新途中继续浏览 | 点刷新，响应前分别搜索、查看测量报告、打开灯箱换帖 | 旧响应到达后，焦点、输入、测量开关和当前帖都不变 | [刷新中断](../tests/browser/navigation.test.mjs)、[请求归属](../tests/state.test.mjs) |
| A2 快速浏览 | 连续滚动、急停、反向、点图。长按松手后再轻点 | 首次跳跃提示显示时反向点按。等待下一页时不多拉一页，也不补跳 | [长滚动与跳跃](../tests/browser/portable.test.mjs)、[规模](../tests/feed-scale.test.mjs) |
| A3 灯箱进出 | 开图、换帖、关闭，卡片可见、有焦点、高亮 | 中段开图后横屏直接关闭。对比关图惯性和首帧前反向滚动。邻图尺寸迟到。打开途中取消，不能晚弹出 | [网格](../tests/browser/grid.test.mjs)、[返回与中断](../tests/browser/resilience.test.mjs)、[导航](../tests/browser/navigation.test.mjs) |
| A4 连续图集 | 换到第二张，换帖再回，关闭重开 | 末帖翻页失败后反复横滑。翻页补入新图后封面不变。轻点后立即打开菜单，混用键盘和触屏 | [图集与手势](../tests/browser/portable.test.mjs)、[帖子索引](../tests/viewer.test.mjs) |
| A5 大图细节 | 横竖屏看大图，缩放、1:1、平移、缩回、换图 | 第二次按住下拖后取消，再上滑换帖。切后台再回 | [单指缩放](../tests/browser/portable.test.mjs)、[大图](../tests/browser/resilience.test.mjs)、[回退](../tests/photo-fallback.test.mjs) |
| A6 视频播放 | 拖动、换帖、清屏、长按倍速，图片与视频来回滑 | 连拖两次让旧帧晚到。定位中暂停、片尾松手、取消拖动。开声后备、静音也被拒、点按恢复。缓冲恢复时缺少 playing 事件 | [帧时序](../tests/seek-frame.test.mjs)、[拖动](../tests/video-scrub.test.mjs)、[浏览器](../tests/browser/portable.test.mjs) |
| A7 弱网 | 依次模拟失败、重复页、空页 | 重排、跳跃、横滑不重试，上滑只重试一次 | [翻页](../tests/browser/portable.test.mjs)、[离线](../tests/browser/resilience.test.mjs)、[超时](../tests/browser/web.test.mjs) |
| A8 返回与恢复 | 首页 → 网格 → 图集第二张 → 两次后退 → 两次前进 → 下一帖 → 关闭，全程只请求一次列表 | 动画未完就反向。搜索或报告打开时分别前进、后退。恢复前滚动。存储失败和双标签编辑 | [连续路径](../tests/browser/portable.test.mjs)、[历史](../tests/browser/navigation.test.mjs)、[存储](../tests/browser/web.test.mjs) |
| 控件外观 | 按压边缘、滑出、快速反向、键盘折返、窄屏放大文字 | 增强对比度、减少动效、横竖屏、两个标签页同时打开 | [控件](../tests/browser/controls.test.mjs) |

### 组合操作回归

核对实际命中、可见像素和操作结果。验证首个测量样本前先等「等待换帖」出现。单独延迟测量模块的测试要在模块到达前完成首次切换。控件存在于 DOM 中不能证明用户能看到或点到它。

| 场景 | 组合操作与预期 | 验证入口 |
| --- | --- | --- |
| A1、A3、A4、A5、A6、A8 | 开图中断再开，图集切图再跨帖，首次失败连试，循环后主动定位，开声回退遇到迟到响应。核对样本归属、筛选后完整复制、返回偏移及清空撤销 | [测量操作](../tests/browser/measurement.test.mjs)、[样本边界](../tests/measurement.test.mjs) |
| A1、A8 | 搜索清空后遇到保存失败，另一个标签页新增词条。重试和撤销都保留新词。重新打开搜索后用键盘撤销，焦点回到新输入框，撤销期限不延长 | [搜索](../tests/browser/controls.test.mjs)、[计时](../tests/state.test.mjs) |
| A1、A2、A7 | 短横屏展开时间范围后点相关版块。横滑不触发列表重试，外部滑动收起后键盘首次激活有效。回到网格纵滑只重试一次 | [控件](../tests/browser/controls.test.mjs)、[弱网](../tests/browser/resilience.test.mjs) |
| A2、A3、A8 | 跳跃后立即反向，网格引导不跟进灯箱。长按卡片松手后再轻点。中段开图旋转后关闭并接管滚动。从搜索草稿或测量报告前进，核对访问、内容与位置 | [跳跃](../tests/browser/web.test.mjs)、[返回](../tests/browser/resilience.test.mjs)、[前进](../tests/browser/navigation.test.mjs) |
| A2、A3、A4、A6、A8 | 首次开图时滚出视口或改点另一张。按住取消、搜索、第二卡或启动 PageDown 时放行模块。展开相关版块后不再弹旧图。轻点、锁速、拖动进度时快速后退再前进。菜单外点按两次、反向拖动、取消。测量迟到前后分别换帖。首帧后立刻暂停 | [灯箱会话](../tests/browser/lightbox.test.mjs)、[触摸滚动](../tests/browser/grid.test.mjs) |
| A1、A3、A4、A5、A6、A8 | 同一视频的两帖往返时封面跟随当前帖。开声回退后旧播放器不能结算首帧。图片节点替换时旧事件不覆盖新图。列表回收保留暂停位置，桌面双向跨 720 px 复查焦点、清屏、锁速和换帖后空格的作用目标 | [来源与工具栏](../tests/browser/lightbox.test.mjs)、[节点与列表回收](../tests/browser/web.test.mjs)、[首帧](../tests/browser/portable.test.mjs) |
| A3、A4、A8 | 轻点后马上开菜单，Tab、方向键和 Esc 只改变当前层。复制时换帖或从另一入口复制，迟到的成功和失败都不更新提示 | [控件](../tests/browser/controls.test.mjs)、[复制](../tests/browser/navigation.test.mjs) |
| A4、A5、A6、A7 | 窄屏看图集，展开测量，旋转并重试。弱网下图像失败、分页、长标题、视频工具和边界提示互不遮挡 | [可见范围](../tests/browser/web.test.mjs)、[短横屏](../tests/browser/portable.test.mjs)、[重试](../tests/browser/resilience.test.mjs) |
| A6 | 定位中改变播放和声音选择，分别测试片尾取消与松手。循环三次不应重建预热。断流恢复时，若没有 playing，确认播放已在有效缓冲内前进才恢复预测 | [视频](../tests/browser/portable.test.mjs)、[音轨](../tests/soundtrack.test.mjs) |
| A1、A6 | 暂停后快进，分别拦住定位事件和新画面。慢提示期间改倍速、点播放和暂停、关闭声音。只计一次定位，恢复前不能自启。画面以片中计时图和帧回调核对。换目标、后台、无轨和缓冲缺口不恢复旧任务 | [帧与时序](../tests/seek-frame.test.mjs)、[声音与测量](../tests/browser/measurement.test.mjs) |
| A1、A4、A6 | 首帧前提交定位或暂停，画面出现后再开声并模拟拒播。授权元素从原位置继续，返回同一帖从头播放。重放定位结束前、后的片头帧，暂停和重新定位均可操作。完整缓存时检查后三条不重载。核对定位次数、受干预样本、已备和不同元素数 | [测量操作](../tests/browser/measurement.test.mjs)、[换源](../tests/measurement.test.mjs) |
| A4、A6 | 列表缺图，灯箱显示已解析封面。分别在首帧前、播放出错重新显示封面后滑走，回拖取消再返回。检查离场节点、回拖与出帧后截图像素，列表和地址查询次数不变 | [手机交互](../tests/browser/portable.test.mjs) |
| A4、A6 | 接续时先送片头帧，再定位或立即滑向图片、视频。早于新定位提交、晚于新定位回调的画面不得撤盖。反拖等到新片头已预热，确认退场、回拖和松手后的预览仍是离开时看见的画面，新播放从头开始 | [交接期间的反向操作](../tests/browser/measurement.test.mjs) |

按[设计规范](DESIGN.md)核对适用的按压、滑出、悬停、选中、禁用、焦点与等待状态。图标和普通按钮的命中范围保持不动，强调按钮的文字在主题色两端都能读清。分段选择要试反向切换，输入框要试输入法确认、删除和撤销。开关重载后保留选择，滑块要试预览、取消、重置与失焦。加载、空列表、双重失败、引导和撤销提示要分别核对出现时机、相互避让、结束条件和重试对象。

## 运行测试

| 时机 | 跑什么 |
| --- | --- |
| 开发中 | 复现用例和 `pnpm run check:scene A7` 等相关场景 |
| 日常交付 | `pnpm validate`、`pnpm run lint`、`pnpm run format:check`、`pnpm test`，补跑受影响的浏览器用例并看 `pnpm run check:standards` |
| 部署 | `pnpm run deploy` 自带检查，每个浏览器用例跑一次，不用先跑审查 |
| 推送到 GitHub | Linux 跑 Chromium，macOS 跑 WebKit |
| 每周、较大或高风险改动 | `pnpm run review`，两个内核按现有分组运行，长滚动 10 轮。较大或高风险改动另做[独立复核](#代码审查) |

先记录改前的表现，修复后用同一操作重跑，同时核对请求次数和资源等副作用。延迟用模拟响应控制，少用固定等待。

```sh
# 从当前改动获得建议，也可用 --base HEAD~1 计入上次提交
pnpm run check:changed

# 图集末帖翻页失败后横滑再上滑，跨两个场景
pnpm run check:scene A4 A7

# 精确复现时仍可按名称单跑
MATRIX_BROWSER=webkit node --test --test-name-pattern='touch journey|touch gallery' tests/browser/portable.test.mjs

# 完整自动检查
pnpm run review
```

- 场景命令跑相关单元测试文件和带标签的浏览器用例，共用一次新构建。跨场景取并集。按发布分组，`test:portable` 用 WebKit，依赖 Chrome 调试协议等 `test:rest` 文件用 Chromium。用 `--list` 预览，参数化测试列公共前缀。未指定场景、未知编号、某个场景没有匹配或没有通过的浏览器用例都会失败。
- 场景是快速抽查。对照实际改动补跑未带标签的测试和真机路径。把值得常跑的回归用例加入快速检查时，在浏览器用例名前加 `[A7] ` 或 `[A4 A7] `。单元文件和路径推荐在[场景配置](../scripts/scenes.mjs)维护。全量检查和发布仍包括未带标签的用例。
- `check:changed` 按路径推荐场景，另列改过的测试文件和适用内核。它和 `check:standards` 默认以 HEAD 为基准，也可指定 `--base REF`。两者都包含暂存、未暂存及未忽略的新文件。已暂存的文件又被修改时，另查暂存版本。实际测试始终运行工作区版本。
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
| 断流和恢复 | `a stall after reveal`、`pausing before data`、`three natural returns`、`keyboard seek during autoplay recovery`、`a stalled paused seek`、`a new selection cannot inherit a press` |
| 播放与测量 | `a late switch to the authorized element`、`a committed keyboard seek counts`、`a user gesture before the first frame`、`deep measurement counts clock-only progress` |
| 封面与控件 | `the waiting cover cannot hide active playback buttons`、`a blocked clip leaves space for pagination`、`the paging ring paints over a held video cover` |
| 图集预取与缓存 | `touch gallery downloads five ahead`、`the next warmed JPEG reaches 1:1`、`a promoted gallery neighbour retains` |
| 1:1 平移 | `reversing a diagonal 1:1 pan`、`a diagonal pan without a JPEG row index`、`EXIF rotation survives JPEG pans` |
| 换帖测量 | `the feed controls measurement`、`measurement stays compact`、`ordinary lightbox skips measurement code` |
| 测量控件 | `measurement sheet has no accent`、`measurement actions use`、`report filters share`、`a disabled copy target`、`the desktop idle timeout`、`large text keeps report` |
| 计时与分组 | `measured time includes`、`retry recovery leaves`、`a native video loop`、`deferred permission denial`、`report separates a gallery` |
| 深度诊断 | `deep mode records cancellation`、`deep mode observes a real swipe`、`deep clear detaches`、`deep report tracks` |

## 需要人看的部分

自动测试看不出手感、闪烁和真实的玻璃效果。桌面 WebKit 不能代替 iPhone Safari：它几乎不呈现 `backdrop-filter` 模糊。

- 竖屏清空搜索后立即打开灯箱，复制当前链接。确认两个操作结果可读，仍能点撤销。反向快速切帖时不能弹出前一帖的复制框。
- 弱网下展开测量，模拟末图与下一页同时失败，再横屏。核对重试目标、加载标记、详情、长标题和播放进度。触屏横屏同时打开热门时间范围和相关版块，点第一项应进入目标版块。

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
- 首帧前暂停，再点「点按播放」。在短横屏、大字和清屏后检查按钮、长标题、作者信息、测量简报及底部进度。底部播放键、速度、声音和进度条应实际可见，不能只测点击命中。右拖取消后恢复。按住时换帖再松手不会触发新帖。静音也被拒时仍可操作。
- 分别在首帧前、出帧后和撤封面后停住数据。连续等待从停稳起满 220 毫秒只出现一个提示。拖动和暂停后提示撤掉，重新停稳重新计时。逐帧确认已出的画面不闪黑、封面不盖回。核对首帧、撤盖、前进和卡顿分段。
- iPhone Safari 开声播放人声，扬声器和蓝牙耳机各录一次。长按 2×、松手、选 1.5× 再回 1×，听够 3 秒再换速。画面不退，进度不停，声音不断、不重叠、不变调。静音再做一遍。
- 打开视频立刻长按，快速松手、连按、改速，以最后一次为准。开测量后换到下一条视频，看报告里的声音准备耗时、降级原因和硬跳次数。未备好可短暂断音，备好后再变速应连续。
- 改动开声或后台下载后，开声连续下滑 8 条视频，每条停 1.5–4 秒，慢网也走一遍。起播不应比改动前慢，用报告里的视频首帧对比。
- Safari 和目标 WKWebView 各跑一次正常网络和一次 8 Mbps、80 毫秒、每条停留 4 秒的对照。分开记录已备、首帧、实际前进、峰值内存与关闭后回落。定位后遇到开声拒播时，画面和声音从所选位置继续。失败页改静音后重试不可发声。
- 接管后拖动、取消、暂停再播，听一次循环接缝。锁速后上下换帖，经过图片再回视频，旧帖不漏声，新帖能出声。关声再开也要有声。
- 拨到静音键开启再试听。锁屏解锁、接听来电再返回，恢复播放后确认有声、音画同步。
- 用 320px 窄屏、放大字号和横屏安全区检查文字是否被裁。
- 深度诊断下延迟开图、取消、重新进入、变速和返回，对照录屏核对首画面、回退与偏移。重复同一组操作并关闭测量，比较手感、发热和内存。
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

较大改动、跨模块高风险改动（如媒体调度、手势接管、存储迁移、发布流程）和验收标准变化在交付前独立复核。自动检查通过不等于审查过代码。

- **独立审查。** 让没参与实现的人或 Agent 看完整改动，包括新文件。只给范围和预期，不透露已有结论。先独立核对行为和回归风险，再对照变更提示。按影响列出位置、复现条件、缺少的证据，修复后复测。没有独立审查条件时如实标明。
- **验收标准。** `pnpm run check:standards` 提示测试删除或改名、标签移除、断言和浏览器验证条件变化、新增跳过或限定运行、预算与基线、约定和检查流程变动。浏览器检查包括像素采样和常用的状态等待。自定义封装、数值含义和等待的用途仍要看差异。命中只提示，脚本执行错误会失败。
- **按影响复核。** 实际改变产品约定或验收标准时，核对依据、授权和替代验证。纯文字校对、等价的选择器更新、正常新增测试本身无需额外审批。
- **先复现再修。** 可复现缺陷的回归测试要在改前因该问题失败、改后通过。浏览器交互在支持的内核上逐条验证，跨内核路径对照 Chromium 和 WebKit。文档与工具用相应的索引检查、命令和反例验证。
- **验证关键断言。** 对新增或重写的关键保护，在临时样例里故意引入对应错误，确认测试能发现。涉及画面时检查截图像素或实际位置，不只看样式计算值。
- **比较性能时**在同一台机器上轮流跑新旧构建。WebKit 不支持 `longtask`，结果为 0 不代表流畅，改看帧间隔。

## 交接核验

会话切换或中断后先看用户最新要求、`git status --short`、`git diff HEAD`、暂存区和未跟踪文件。核对每项的实际实现、主路径、反例和证据。中断或未回报的任务保留为待办，接管后复验。待定决策、未验证的设备和发布状态单列。

跨会话任务需要核验时，在完整审查前把本次范围写在本地 `reports/handoff.json`。普通开发和 CI 不需要这份文件。例如要核对搜索和返回，可从以下内容开始。

```json
{
  "tasks": [
    { "name": "搜索撤销", "status": "pending", "evidence": "" },
    { "name": "返回后恢复原位", "status": "pending", "evidence": "" }
  ],
  "independent": { "status": "pending", "input": "", "evidence": "" }
}
```

1. 运行 `pnpm run review`。新一轮启动时将本地报告标为未结束，旧进程无法覆盖它。输入在审查期间发生变化会失败。只有双内核、10 轮长滚动、整项检查无跳过且全部通过时，`reports/review.md` 才会在末尾写入「核验输入」。仍需查看各套件内部的跳过项。
2. 逐项把已验证的结果写入 `evidence`，将对应的 `status` 改为 `passed`。完成[独立复核](#代码审查)后记录复核范围、结论与依据，将对应报告的 64 位核验输入填入 `independent.input`。证据不足时保留未完成状态。
3. 运行 `pnpm run check:handoff` 核对工作区、任务和复核版本。源码、资源、配置、文档、测试、脚本（含未忽略的新文件）及任务名称和顺序参与核对。仅暂存、提交相同内容或补写结论不会改变输入。修改范围或实现后需重跑完整审查并复核差异。

报告和任务记录只保存在本地。命令可以发现记录缺失或版本不一致，证据的真实性和覆盖范围仍需人工或独立审阅者判断。

## 经验归档

在原位置更新一次，避免复制同一条规则。可复现缺陷留回归测试，只能在真机判断的现象留在[人工检查](#需要人看的部分)。用户选择写入 [UX](UX.md) 和行为测试，值得保留的取舍、失败依据和重评条件写入[原决策](DECISIONS.md#如何更新)。模块职责变化更新[架构](ARCHITECTURE.md)，可重复测量的方法更新[基线](BASELINE.md)。普通重构用提交说明，局部原因用注释，反复出现的工程错误优先补自动检查。

改动索引、文档标题或测试名称后跑 `pnpm run check:index`。它检查本地 Markdown 链接和标题、场景与决策编号的双向关联、[推荐用例](#运行测试)前缀以及场景选测入口。新增决策时，把编号填到每个相关场景里。覆盖全部场景的决定可只在任务索引表前写一次。
