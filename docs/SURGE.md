# 列表来源与 Surge 维护

列表使用 `www.reddit.com`，不要改去 `old.reddit.com`。

普通版块是 `<shreddit-post>`，翻页用帖子 id。版块搜索是另一套页面：`/svc/shreddit/r/{版块}/search/?q=&type=posts&sort=`。用 `data-thingid` 取帖，图片从 `preview.redd.it` 还原成 `i.redd.it`。下一页是 HTML 里的 `cursor`，不是帖子 id。应用的 `best` 对应搜索的 `relevance`，`rising` 对应 `hot`。

本机终端直接请求 Reddit 经常是 403。核对列表用已登录浏览器，或走本机 Surge 代理。

## 搜索续页

同一版块、排序和搜索词的两份结果可能以同一个帖子结尾。新前端在搜索首屏和刷新时传 `rm_page=start`，脚本把这份结果的续页引用放进 `data.rm_page`。前端原样保存，下一页与 `after` 一起传回。引用只在应用和脚本之间使用。普通版块不变。

脚本保留 64 个搜索槽，每份新的非空首屏或刷新占一个槽。每槽保留最近的 8 个版本，续页时优先保留直接父版本。深翻另一份结果不会挤占本槽。脚本核对引用、搜索条件和本页帖子。过期、损坏或不匹配时按失败处理，不能改用其他搜索的下一页。存储写入失败仍返回已读帖子和 `lost`，再次续页按失败处理，用户可以刷新。明确空页返回空数组和 `null` 引用。

旧客户端不传引用，旧脚本首屏不回引用，两种情况都沿用旧的 `after` 行为，无法保证同词搜索隔离。已接受引用后不得降级，脚本回退时可刷新重开。验证时用 `MATRIX_PARSER` 指向同一版脚本，检查[存储与兼容](../tests/partial.test.mjs)和[前进后退](../tests/browser/navigation.test.mjs)的实际续页内容。

## Surge

Surge 仓库只放要推送的模块和脚本，不要在那里加说明文件。

模块从 `https://raw.githubusercontent.com/iCorale/surge/main/Script/RedditMatrix.js` 拉取。不要改回 jsDelivr。

本机启用的是已安装模块，脚本地址就是上面的 GitHub 链接。不要在配置目录再放一份 `RedditMatrix.js`。列表解析逻辑维护在 Surge 仓库的 `Script/RedditMatrix.js`。

本地调试直接跑仓库里的脚本，最后一个参数是要测的列表地址。参数以 `http` 开头时，脚本按这个地址取列表，不检查 `Origin`：

`surge-cli script evaluate <Surge 仓库>/Script/RedditMatrix.js http-request 45 auto <列表 URL>`

这用的是 Surge 自己的运行环境。要连拦截和 `Origin` 一起测时，临时把已安装模块的 `script-path` 指到仓库里这份的绝对路径，用 `127.0.0.1:8888` 发请求。测完改回 GitHub 地址。不要把临时路径提交进模块。

Surge 仓库改完直接提交并推送，不用先问。不推送就测不到实际效果。推送后用 `surge-cli external-resource list` 找到这条脚本，再 `external-resource update <对应的 key>`。更新成功后不用开关模块。

Surge 脚本没有 `URL` 和 `btoa`。持久存储是 `$persistentStore.write(值, 键)`。键只能是字母、数字、`.`、`_`、`-`，最长 128。搜索游标写在这里，不能只放内存。

i.redd.it 只给 `localhost` 和 `127.0.0.1` 返回 `Access-Control-Allow-Origin`，正式站点和局域网地址都读不到原图字节，只能交给浏览器整图解码，超大图无法分块解码。模块因此解密 i.redd.it，把这个响应头统一改成 `*`。图片请求不带凭据，Surge 只改响应头，正文边收边转发。没开模块的设备会在打开换帖测量后显示 `直读失败 network·reddit`。

只替换 `Origin` 或 `Referer` 来自这些地址的列表请求：`https://icorale.github.io`，以及 `localhost`、`127.0.0.1`、`*.local` 和局域网（`10.`、`172.16`–`172.31`、`192.168`）。核对时请求要走 Surge 的 HTTP 代理，并带上述来源。增强模式关闭时 curl 不会用系统代理；当前配置的代理是 `127.0.0.1:8888`。
