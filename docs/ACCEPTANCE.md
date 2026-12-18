# 体验验收与定期审查

日常改动选受影响的行，走通主路径和右边的中断场景。完整审查走 A1–A8。先读[对应的交互约定](UX.md)，遇到取舍再查[决策依据](DECISIONS.md)。下表给出测试入口，人工观察项可能超出自动断言。

| 场景 | 连续操作与通过条件 | 中断或反例 | 自动化入口 |
| --- | --- | --- | --- |
| A1 首页到版块 | 手机输入 space，进入网格，看首图，再返回。保留输入和有效最近记录 | 请求慢时切排序，再模拟刷新失败。旧结果不覆盖新选择，原列表仍可用 | [首页](../tests/browser/feed.test.mjs)、[列表](../tests/browser/listing.test.mjs)、[刷新](../tests/browser/interactions.test.mjs) |
| A2 快速浏览 | 连续滚动、急停、反向、点图。落点可见，资源峰值有界 | 待下一页时点跳跃。既不多拉一页，也不因数据迟到而补跳 | [长滚动与跳跃](../tests/browser/portable.test.mjs)、[规模](../tests/feed-scale.test.mjs) |
| A3 灯箱进出 | 开图、换帖、关闭。当前卡片可见、获得焦点并高亮，观察闪动 | 延迟邻图高度。手不动时稳定落点，已主动滚动时不拉回。打开过程中取消不能晚弹出 | [网格](../tests/browser/grid.test.mjs)、[导航](../tests/browser/navigation.test.mjs) |
| A4 连续图集 | 换到第二张，换帖再回，关闭重开。折叠回封面，展开回当前图 | 末帖翻页失败后反复横滑，不增加列表请求。复制两张图时让下一页补入第三张。旧复制完成后保留选择，再复制得到有序的三条链接 | [图集与手势](../tests/browser/portable.test.mjs)、[帖子索引](../tests/viewer.test.mjs) |
| A5 大图细节 | 横竖屏看大图，双指缩放、1:1、平移、缩回、换图重复。检查单像素细节和资源释放 | 轻点后第二次按住下拖。松手保持放大，取消后上滑能换帖。另测切后台再回有无黑屏和重载 | [单指缩放](../tests/browser/portable.test.mjs)、[大图](../tests/browser/resilience.test.mjs)、[回退](../tests/photo-fallback.test.mjs) |
| A6 视频播放 | 使用本地测试片段，拖动、切换、清屏、长按倍速。核对画面、时间、比例和声音选择 | 连拖两次，让旧帧晚到。循环片尾松手应停住，取消拖动应回到起点。拒绝有声自动播放后再换视频，检查临时回退范围 | [帧时序](../tests/seek-frame.test.mjs)、[拖动](../tests/video-scrub.test.mjs)、[浏览器](../tests/browser/portable.test.mjs) |
| A7 弱网 | 依次模拟失败、重复页、空页，记录请求数、游标和等待提示 | 重排、跳跃、横滑均不重试。上滑重试一次。离开或超时后无残留等待 | [翻页](../tests/browser/portable.test.mjs)、[离线](../tests/browser/resilience.test.mjs)、[超时](../tests/browser/web.test.mjs) |
| A8 返回与恢复 | 首页 → 网格 → 图集第二张 → 两次后退 → 两次前进 → 下一帖 → 关闭。恢复原图和新落点，全程列表请求一次 | 动画未完立刻反向导航。切排序后旧灯箱不重开。另测存储失败和双标签编辑 | [连续路径](../tests/browser/portable.test.mjs)、[历史](../tests/browser/navigation.test.mjs)、[存储](../tests/browser/web.test.mjs) |

## 选择验证范围

先在同一环境记录改前行为。可控延迟用模拟响应释放时机复现，少用固定等待。修复后用同一输入重跑，核对用户能看到的结果与请求、资源等副作用。

```sh
# 局部例子，默认用临时构建
MATRIX_BROWSER=chromium node --test --test-name-pattern='late portrait measurements' tests/browser/grid.test.mjs
MATRIX_BROWSER=webkit node --test --test-name-pattern='touch journey|touch gallery' tests/browser/portable.test.mjs

# 复查历史决策 D03、D04、D14、D16
(
  for browser in chromium webkit; do
    MATRIX_BROWSER="$browser" node --test --test-name-pattern='failure and repeated pages|a jump with insufficient|one-thumb zoom|a late gallery member' tests/browser/portable.test.mjs || exit 1
  done
)

# 完整自动检查，在仓库根目录执行
pnpm run review
```

完整审查按[审查流程](REVIEW.md)补充人工判断。以上不发布网站。浏览器安装、产物与体积检查见 [README](../README.md)。涉及外部解析器时按 [Surge 说明](SURGE.md) 确认来源，在可信脚本可用时设置 `MATRIX_PARSER` 再跑解析用例。跳过的用例须明确列出。单独运行浏览器测试时若沿用已有构建，核对 `MATRIX_TEST_BUILD` 指向本次源码的产物。

## 手机真机补验

固定机型、系统、浏览器、方向、网络、缓存和素材。用普通风景照、带细条纹的超大图和带时间标记的本地视频。先做一次，再连续重复并记下轮数。比较相同路径的录屏，标记首个异常动作和恢复方式。

重点观察浏览器地址栏收起、边缘返回、双指取消、触控误触、发热、切后台后页面是否重载。能采集时记录浏览器进程内存峰值与退出后的变化。无法接触真机时，列出未验项。DOM、堆内存和对象 URL 计数不能证明真机进程安全。

## 审查后留下什么

- 先报可复现问题，按影响排序，附最短操作、预期、实际、环境和证据。偶发异常注明次数。性能变化参照[基线](BASELINE.md)，先复测再下结论。
- 对最近变更多走一个未被单项测试覆盖的组合。把缺陷、建议和未验证项分开。没有新证据时不用增加规则。
- 修复时用回归测试保留可执行的经验。反复误解的行为补一个反例。重要取舍补决策依据。用户改变选择时移除冲突的旧约定。
- 交付可简写为「原操作与问题 → 改后结果及原因 → 保留行为 → 环境、证据和未验风险」。审查任务本身不授权修改或发布。
