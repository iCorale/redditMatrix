import type { VisitSummary } from './deepVisit'
import type { VideoTrace } from './videoTrace'
import {
  describeSample, KIND_LABEL, SCOPE_LABEL, LOOKUP_LABEL, OUTCOME_LABEL, PATH_LABEL, REASON_LABEL, round, slowest, soundCounts,
  type DetailSample, type Sample
} from './diagnostics'

function percentile(values: number[], rank: number) {
  if (!values.length) return undefined
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.ceil(rank * sorted.length) - 1)]
}

type Measured = 'content' | 'frame' | 'revealed' | 'handoff' | 'size' | 'download' | 'decode' | 'lookupTime' | 'queue' | 'compute'
type Metric = Measured | ((sample: Sample) => number | undefined)

function readings(group: Sample[], key: Metric) {
  return group.flatMap(sample => {
    if (sample.intervention && (key === 'frame' || key === 'revealed' ||
      (key === 'content' && sample.intervention.beforeContent))) return []
    if (sample.background) {
      const beforeHide = key === 'handoff' ? !!sample.visibleThrough : key === 'content' && sample.visibleThrough === 'content'
      if (!beforeHide) return []
    }
    if (key === 'frame' && (sample.outcome || sample.frameSource === 'data')) return []
    if (key === 'revealed' && sample.revealBackground) return []
    const value = typeof key === 'function' ? key(sample) : sample[key]
    return value === undefined ? [] : [value]
  })
}

export function frameStats(group: Sample[]) {
  const times = readings(group, 'frame')
  return { times, median: percentile(times, 0.5), p90: percentile(times, 0.9) }
}

function spread(group: Sample[], key: Metric) {
  const values = readings(group, key)
  const middle = percentile(values, 0.5)
  return middle === undefined ? '-' : `${middle}/${percentile(values, 0.9)}`
}

const incompleteProgress = '自动前进未完成 · '
const interruptedBy = {
  pause: '暂停', seek: '定位', background: '后台', closed: '关闭', switch: '换帖', failed: '失败', manual: '等待点按'
}
const source = { preload: '预热接管', authorized: '授权元素', current: '沿用当前元素', new: '新建元素' }
const output = { muted: '静音', independent: '独立音轨', native: '原生' }
const prompt = { permission: '权限拒绝', interrupted: '播放中止', unknown: '未分类失败' }

function describeSegment(segment: NonNullable<VideoTrace['last']>, index: number) {
  const s = segment
  const b = s.buffer
  const rate = (target: number, locked: boolean) => target + '×' + (locked ? '锁定' : '')
  const target = rate(s.target, s.locked), initial = rate(s.initialTarget, s.initialLock)
  const advance = s.frameSource === 'data' ? '时钟前进' : '帧前进'
  const speed = initial === target ? target : initial + '→' + target
  return [
    `第 ${index} 段 · ${source[s.origin]} ${s.at} · ${s.frameSource === 'data' ? '就绪' : '帧'} ${s.frame ?? '—'} · 撤 ${s.revealed ?? '—'} · ${advance} ${s.advance?.at ?? '—'}`
      + (s.presented === undefined ? '' : ` · 丢 ${s.dropped}/${s.presented}`),
    `目标 ${speed} · 实际 ${s.actual}× · 确认于 ${s.appliedAt} ms · `
      + (b ? `接管时缓冲 ${round(b.media)} s，可播 ${round(b.playable)} s${b.loop ? '（完整循环）' : ''}` : '接管时缓冲未知'),
    [
      (s.soundAtStart ? '请求开声' : '请求静音') + (s.soundAtStart === s.sound ? '' : s.sound ? '→开声' : '→静音'),
      s.audibleDenied && `开声被拒 ${s.audibleDenied} 次`, s.silentDenied && `静音被拒 ${s.silentDenied} 次`,
      `原生静音${s.muted ? '开' : '关'}`, `输出${output[s.output]}`,
      s.prepare !== undefined && `准备 ${s.prepare}`, s.ready !== undefined && `已备 ${s.ready}`,
      s.takeover !== undefined && `接管 ${s.takeover}`, s.fallback && `降级原因 ${s.fallback}`
    ].filter(Boolean).join(' · ')
  ]
}

export function playbackLines(trace?: VideoTrace, retry = false) {
  if (!trace) return []
  const { first, last, advance, count, interrupted } = trace
  const path = first && [source[first.origin], count > 2 && `共 ${count} 段`,
    count > 1 && last && '改用' + source[last.origin]].filter(Boolean).join(' → ')
  const progress = advance && `第 ${advance.segment} 段${advance.kind === 'frame' ? '帧' : '时钟'}前进 ${advance.at} ms`
  return [
    retry ? '最近重试播放 · 从重试起算（ms）' : '首试播放 · 从换帖起算（ms）',
    [path, interrupted ? `自动前进中断（${interruptedBy[interrupted]}）` : progress ?? '等待前进',
      interrupted && progress && '恢复后' + progress,
      trace.mutedFallbacks && `退静音 ${trace.mutedFallbacks} 次`, trace.prompt && prompt[trace.prompt],
      trace.manual && `手动恢复 ${trace.manual} 次`
    ].filter(Boolean).join(' · '),
    ...first ? describeSegment(first, 1) : [],
    ...last && count > 1 ? describeSegment(last, count) : []
  ]
}

// Clock samples, interrupted attempts and progress after a gesture are
// useful evidence, but none of them belongs in the automatic frame ranks.
function playbackSummary(group: Sample[]) {
  const traces = group.flatMap(sample => sample.trace ?? [])
  if (!traces.length) return []
  const incomplete = new Map<string, number>()
  const frames: number[] = [], clocks: number[] = []
  let manual = 0, muted = 0, replacements = 0
  for (const trace of traces) {
    manual += trace.manual ?? 0
    muted += trace.mutedFallbacks ?? 0
    replacements += trace.replacements ?? 0
    if (!trace.interrupted && trace.advance) {
      if (trace.advance.kind === 'frame') frames.push(trace.advance.at)
      else clocks.push(trace.advance.at)
    } else {
      const why = trace.interrupted ? interruptedBy[trace.interrupted] : '待测'
      incomplete.set(why, (incomplete.get(why) ?? 0) + 1)
    }
  }
  const ranks = (values: number[]) => `${values.length}/${traces.length} · 中位 / P95 ${percentile(values, 0.5) ?? '—'}/${percentile(values, 0.95) ?? '—'} ms`
  return [
    `自动帧前进 ${ranks(frames)}`,
    ...clocks.length ? [`时钟前进 ${ranks(clocks)}`] : [],
    ...incomplete.size ? [incompleteProgress + [...incomplete].map(([reason, n]) => reason + ' ' + n).join(' · ')] : [],
    `改用授权元素 ${replacements} · 退静音 ${muted} · 手动恢复 ${manual}`
  ]
}

export function describePatch(patch: DetailSample, index: number) {
  const { path, scale, x, y, ms, work, worker, denominator } = patch
  const zoom = scale === 1 ? '1:1' : `原图${round(scale * 100)}%`
  const parts = [`  #${patch.ordinal ?? index + 1} ${PATH_LABEL[path]} ${patch.fit ? '适屏 ' : ''}${zoom} 中心 ${round(x * 100)}%,${round(y * 100)}% 总 ${ms}`]
  const time = (label: string, value?: number) => {
    if (value !== undefined) parts.push(`${label} ${Math.round(value)}`)
  }
  if (path === 'browser') {
    time('分块失败', patch.failed)
    time('等原图', patch.browser)
    time('定位', patch.draw)
  } else {
    time(patch.cached ? '原文件 复用' : '原文件 重读', patch.read)
    const jpeg = work?.jpeg
    if (work && jpeg && worker !== undefined) {
      parts.push(jpeg.reused ? '复用解码器' : '新解码器')
      const overhead = Math.max(0, worker - work.load - work.decode - work.encode)
      // Allow clock rounding, but omit the split if the two time origins disagree.
      const out = Math.min(overhead, Math.max(0, jpeg.outbound))
      const split = Math.abs(out - jpeg.outbound) <= 1
        ? `（去程 ${Math.round(out)} 回程 ${Math.round(overhead - out)}）` : ''
      parts.push(`调度 ${Math.round(overhead)}${split}`)
      time('载入', work.load)
      time('准备', jpeg.prepare)
      time('跳行', jpeg.skip)
      time('解码', work.decode - jpeg.prepare - jpeg.skip)
      time(jpeg.pixels ? '像素' : '位图', work.encode)
    } else time('分块处理', worker)
    time('绘制', patch.draw)
    if (patch.overlap !== undefined) parts.push(`沿用 ${patch.overlap}%`)
    if (jpeg) {
      parts.push(`采样 1/${denominator}`)
      for (const seek of [jpeg, jpeg.second]) {
        if (!seek) continue
        parts.push(`起行 ${seek.start}`)
        if (seek.resumed < 0) parts.push('索引未启用')
        else if (!seek.start) parts.push('无需跳行')
        else parts.push(seek.resumed ? `索引命中 ${seek.resumed} 行` : '索引未命中')
      }
    }
    if (patch.canvas) {
      const { width, height, index, count } = patch.canvas
      parts.push(`画布 ${width}×${height}` + (count > 1 ? ` 第 ${index}/${count} 块` : ''))
    }
  }
  return parts.join(' ')
}

const soundReady = (sample: Sample) => sample.sound?.background ? undefined : sample.sound?.ready

/** Medians and 90th percentiles per media kind and switch scope. */
export function summarize(samples: readonly Sample[]) {
  const kinds = Object.keys(KIND_LABEL)
  return groupStats(samples).sort((a, b) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind)).map(describeGroup)
}

function describeGroup(stats: ReturnType<typeof groupStats>[number]) {
  const { group, kind } = stats
  const prepared = group.filter(sample => sample.prepared)
  const levels = [4, 3, 2].map(level => [level, prepared.filter(sample => sample.ready === level).length])
    .filter(([, count]) => count).map(([level, count]) => `r${level} ${count}`)
  const ahead = percentile(prepared.map(sample => sample.ahead).filter((value): value is number => value !== undefined), 0.5)
  const count = (test: (sample: Sample) => boolean | undefined) => group.filter(test).length
  const stages = (['idle', 'download', 'decode', 'ready'] as const)
    .map(stage => [stage, count(sample => !sample.prepared && sample.stage === stage)] as const)
    .filter(([, total]) => total)
    .map(([stage, total]) => `${{ idle: '未开始', download: '下载中', decode: '解码中', ready: '已解码' }[stage]} ${total}`)
  const files = group.filter(sample => sample.size !== undefined || sample.download !== undefined)
  const tally = (values: (string | undefined)[]) => {
    const totals = new Map<string, number>()
    for (const value of values) if (value) totals.set(value, (totals.get(value) ?? 0) + 1)
    return [...totals].map(([value, total]) => `${value} ${total}`).join(' ')
  }
  const failures = tally(group.map(sample => sample.failure && `${sample.failure}·${sample.host ?? 'other'}`))
  const lookups = tally(group.map(sample => sample.known === false && sample.lookup ? LOOKUP_LABEL[sample.lookup] : undefined))
  const lookupTimes = group.filter(sample => sample.lookupTime !== undefined)
  const browserLoads = group.filter(sample => sample.failure && sample.decode !== undefined)
  const paths = tally(group.map(sample => sample.path && PATH_LABEL[sample.path]))
  const reasons = tally(group.map(sample => sample.path === 'browser' && sample.reason && sample.reason !== 'read'
    ? REASON_LABEL[sample.reason] : undefined))
  const regional = group.filter(sample => sample.path === 'region')
  const sounds = group.flatMap(sample => sample.sound ?? [])
  const detailed = group.filter(sample => sample.details?.length)
  return [
    `${KIND_LABEL[kind]} ${group.length} 次，已备 ${prepared.length}${levels.length ? `（${levels.join(' ')}）` : ''}`,
    ...ahead === undefined ? [] : [`已备缓冲中位 ${ahead}s`],
    ...stages.length ? [`交接时${stages.join(' ')}`] : [],
    ...count(sample => sample.known === false) ? [`待查 ${count(sample => sample.known === false)}${lookups ? `（${lookups}）` : ''}`] : [],
    ...lookupTimes.length ? [`查 ${spread(lookupTimes, 'lookupTime')}`] : [],
    ...count(sample => sample.cover === false) ? [`无封面 ${count(sample => sample.cover === false)}`] : [],
    `见 ${spread(group, 'content')}`,
    `${kind === 'image' ? '图' : '帧'} ${spread(group, 'frame')}`,
    ...kind === 'image' || kind === 'embed' ? [] : [`撤 ${spread(group, 'revealed')}`],
    ...files.length ? [`原文件 ${spread(files, 'size')}MB，下 ${spread(files, 'download')}，解 ${spread(files, 'decode')}`] : [],
    ...paths ? [`解码 ${paths}${reasons ? `（${reasons}）` : ''}`] : [],
    ...regional.some(sample => sample.compute !== undefined)
      ? [`分块 等 ${spread(regional, 'queue')} 算 ${spread(regional, 'compute')}`] : [],
    ...failures ? [`直读失败 ${failures}，浏览器 ${spread(browserLoads, 'decode')}`] : [],
    ...detailed.length ? [`细节首块 ${spread(detailed, sample => sample.details?.[0].ms)}，最慢 ${spread(detailed,
      sample => sample.slowestDetail ?? (sample.details && slowest(sample.details)))}`] : [],
    ...sounds.length ? [`声音已备 ${readings(group, soundReady).length}/${sounds.length}，耗时 ${spread(group, soundReady)}`,
      soundCounts(sounds)] : [],
    `转圈 ${stats.spinners}`,
    `长帧 ${stats.longFrames}`,
    `卡 ${stats.stalls}`,
    ...stats.presented ? [`丢 ${stats.dropped}/${stats.presented}`] : [],
    ...(['failed', 'unavailable'] as const).filter(outcome => count(sample => sample.outcome === outcome))
      .map(outcome => `${OUTCOME_LABEL[outcome]} ${count(sample => sample.outcome === outcome)}`)
  ].join('，')
}

// One definition for the sheet and for exported denominators. Each switch
// contributes at most one primary time, regardless of its retry count.
export function groupStats(samples: readonly Sample[]) {
  const groups = new Map<string, Sample[]>()
  for (const sample of samples) {
    const key = sample.kind + '-' + (sample.context?.scope ?? 'post')
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(sample)
  }
  return [...groups].map(([key, group]) => {
    const { kind, context } = group[0]
    const stats = frameStats(group)
    const count = (test: (s: Sample) => unknown) => group.filter(test).length
    const sum = (read: (s: Sample) => number | undefined) => group.reduce((n, s) => n + (read(s) ?? 0), 0)
    const frameWaits = sum(s => s.frameWaits), frameSpinners = sum(s => s.frameSpinners), bufferSpinners = sum(s => s.bufferSpinners)
    const playback = [
      ...frameWaits ? [`撤前等待 ${frameWaits} 次 · ${sum(s => s.frameWaitMs)} ms`] : [],
      ...frameSpinners || bufferSpinners ? [`首帧后提示 ${frameSpinners} · 缓冲提示 ${bufferSpinners}`] : [],
      ...playbackSummary(group)
    ]
    const outcomes = [
      ['等待中', count(s => s.frame === undefined && !s.outcome && !s.ended)],
      ['已中断', count(s => s.frame === undefined && !s.outcome && s.ended)],
      ['首次失败', count(s => s.outcome === 'failed')],
      ['不可用', count(s => s.outcome === 'unavailable')],
      ['跨后台', count(s => s.background || s.revealBackground || s.sound?.background)],
      ['数据就绪回退', count(s => s.frameSource === 'data')],
      ['帧数重置', count(s => s.qualityReset)],
      ['播放故障', count(s => s.playbackFailed)],
      ['首帧前干预', count(s => s.intervention)],
      ['重试', sum(s => s.retries)],
      ['已恢复', sum(s => s.recoveries)],
      ['重试中', count(s => s.retry && !s.ended && !s.retry.outcome && s.retry.frame === undefined)],
      ['重试中断', count(s => s.retry && s.ended && !s.retry.outcome && s.retry.frame === undefined)],
      ['最近重试失败', count(s => s.retry?.outcome || s.retry?.playbackFailed)]
    ].filter(([, n]) => n).map(([label, n]) => label + ' ' + n).join(' · ')
    return {
      ...stats, key, kind, group, playback, scope: SCOPE_LABEL[context?.scope ?? 'post'],
      p95: percentile(stats.times, 0.95), max: stats.times.length ? Math.max(...stats.times) : undefined,
      outcomes, prepared: count(s => s.prepared), spinners: count(s => s.spinner),
      stalls: sum(s => s.stalls), stallMs: sum(s => s.stallMs), seeks: sum(s => s.seeks),
      seekMs: sum(s => s.seekMs), dropped: sum(s => s.dropped), presented: sum(s => s.presented),
      longFrames: sum(s => s.longFrames), content: readings(group, 'content').length,
      revealed: readings(group, 'revealed').length, handoffs: readings(group, 'handoff').length,
      handoff: spread(group, 'handoff')
    }
  })
}

function summaryLines(samples: readonly Sample[]) {
  return groupStats(samples).flatMap(stats => {
    const { scope, group, times, outcomes, max, p95 } = stats
    const n = group.length
    const line = [
      `有效 ${times.length}/${n}`, `P95 ${p95 ?? '-'}，最慢 ${max ?? '-'}`,
      `见 ${stats.content}/${n} 有值`,
      ...stats.kind === 'image' ? [] : [`撤 ${stats.revealed}/${n} 有值`],
      `交接 ${stats.handoff}（${stats.handoffs}/${n}）`,
      ...stats.stalls ? [`停顿 ${stats.stallMs} ms`] : [],
      ...stats.seeks ? [`定位 ${stats.seeks} 次·${stats.seekMs} ms`] : [],
      ...outcomes ? [outcomes] : []
    ]
    return [scope + ' · ' + describeGroup(stats), line.join('，'), ...stats.playback]
  })
}

export function diagnosticsReport(samples: readonly Sample[], environment: string, visits: readonly VisitSummary[] = []) {
  return [
    `redditMatrix 换帖测量 v2 · ${environment}`,
    '帧源 · 播放器有效帧 1',
    '图片已备口径 2 · 已加载的预览或可接管的已解码节点。仅已显示的预览记为交接时可见。中断保留已完成的下载和查址耗时。',
    '首次尝试按跨帖/帖内和媒体分类。有效=前台首次成功，等待、中断、失败、跨后台、首帧前干预、数据就绪回退和手动重试不参与首帧分位。各阶段仅统计有值样本。等待=截至复制、失败或中断时已等的毫秒数。手动重试从点按起算，只展开最近一次。'
      + '中位/P90 毫秒，从提交换帖起算。交接=同步切换耗时，见=首个画面（预备帧、封面或首帧），帧=视频帧回调，图=图片可用，'
      + '撤=封面从视频下方移除，转圈=出现中央加载提示，长帧=头 1 秒超过 50 毫秒的帧，丢=首帧后前台有效区间丢帧/总帧。'
      + 'r=交接时 readyState·播放点后已缓冲秒数，待查=Redgifs 文件地址尚未查到，卡=撤封面后播放缓冲次数，主动定位单列。'
      + '待查后注明当时查询状态（未发、查询中·已等毫秒、失败过、无文件），查=这次地址查询毫秒。'
      + '图片未备时记交接时进度（未开始、下载中 百分比·已下载毫秒、解码中、已解码），原文件=下载的文件 MB·百万像素·格式，下=下载毫秒。'
      + '灯箱平时显示由原文件生成的适屏画面，解=生成它的毫秒，括号里是分块解码器的等=排队、载=启动并载入文件、算=解码计算、编=编码成图片。'
      + '浏览器=改由浏览器解码整图的毫秒，括号里是原因。直读失败=读不到原文件的原因·图床，之后由浏览器自己下载解码。'
      + '细节=每次请求局部细节到绘制提交的毫秒（首块、最慢、块数，含适屏自动补细节）。',
    ...samples.some(sample => sample.trace) ? [
      '深度诊断按首试统计。前进取同段连续两帧媒体时间增加时的第二次回调，无帧回调时单列时钟。干预后的前进只供排查。各段耗时从本次尝试开始，缓冲和可播按接管时实际速率折算。手动恢复按点按次数计。'
    ] : [],
    ...samples.some(sample => sample.sound || sample.retry?.sound) ? ['声音=换帖到音轨备好的毫秒数，降级=临时关音轨次数/开声变速次数，硬跳=重新对位次数，跟随期间增益为零。接管记录输出切换，不测量实际听感。'] : [],
    ...samples.some(sample => sample.details?.length || sample.retry?.details?.length) ? [
      '逐块明细按完成顺序排列。日常保留首块和最近 15 块，深度保留首块和最近 63 块，总数和最慢值覆盖全部。倍率按屏幕物理像素与原图像素之比计算，中心为请求时可见区域的横、纵百分比。'
      + 'JPEG 调度去程到 Worker 开始处理，含首次启动，回程含位图传回和主线程等待。载入含实例化与文件复制，准备含解码器初始化，跳行为跳至采样起行的耗时，'
      + '解码含缩放，像素为复制局部像素，位图含旋转，绘制为画布提交。起行按文件方向和采样尺寸从 0 算，含预留边缘。索引命中为实际跳过的采样行数，可能只覆盖部分。'
      + '沿用为复用上块画布的面积比例，斜移列出两条补边的起行，耗时合计。浏览器记录等待原图和定位耗时。各段独立取整，不含屏幕合成。'
    ] : [],
    ...summaryLines(samples),
    '',
    ...samples.flatMap(sample => [
      (sample.sequence === undefined ? '' : '#' + sample.sequence + ' ') + describeSample(sample),
      ...playbackLines(sample.trace).map(line => '  ' + line),
      ...playbackLines(sample.retry?.trace, true).map(line => '  ' + line),
      ...sample.details?.map(describePatch) ?? [],
      ...sample.retry?.details?.length ? ['  最近重试细节', ...sample.retry.details.map(describePatch)] : []
    ]),
    ...visits.length ? ['', '深度诊断（独立访问，不计入换帖）', ...visits.flatMap(describeVisit)] : []
  ].join('\n')
}

export function describeVisit(v: VisitSummary) {
  const status = { opening: '打开中', active: '浏览中', closing: '返回中', returned: '已返回',
    cancelled: '已取消', interrupted: '已中断', failed: '打开失败' }
  const back = v.backstep
  const interrupted = Object.entries(v.interrupted ?? {})
  const pending = v.videoSwitches - v.frameAdvances - v.clockAdvances - interrupted.reduce((n, [, count]) => n + count, 0)
  return [
    `访问 #${v.number} · ${v.start === 'tap' ? '点选' : '历史恢复'}${v.kind === 'image' ? '图片' : '视频'} · ${status[v.state]} · ${v.viewport}`,
    [
      v.warm ? '模块复用' : v.moduleMs === undefined ? '模块未就绪' : `模块 ${v.moduleMs} ms`,
      v.cancelMs === undefined ? '' : `取消 ${v.cancelMs} ms`,
      v.firstFailureMs !== undefined ? `首项失败 ${v.firstFailureMs} ms` : v.firstMs === undefined ? '未见首项'
        : `首项${v.fallback ? '数据就绪' : '可用'} ${v.firstMs} ms`,
      v.returnMs === undefined ? '' : `返回 ${v.returnMs} ms`,
      v.drift === undefined ? '' : `偏移 ${v.drift} px`, v.background ? '跨后台' : ''
    ].filter(Boolean).join(' · '),
    `拖动 ${v.drags} 次，响应最慢 ${v.dragMs ?? '—'} ms · 动画 ${v.animations} 次，最大帧间隔 ${v.gap ?? '—'} ms`,
    `变速 ${v.rates} 次` + (back ? `，最大回退 ${back.ms} ms（${back.from.toFixed(3)}→${back.to.toFixed(3)} s，${back.fromRate}→${back.toRate}×）` : '')
      + (v.noFrameSignal ? ' · 无帧回调，无法判断回退' : ''),
    `预热视频 ${v.created}，接管 ${v.taken}，已备 ${v.ready}，未用释放 ${v.unused}，在途 ${v.created - v.taken - v.unused}`,
    `节点释放 / 挂载　图片 ${v.releasedPhotos}/${v.photos} · 视频 ${v.releasedVideos}/${v.videos}`,
    `前台不同元素 ${v.distinctVideos} · 在场 ${v.videos - v.releasedVideos} · 改用授权元素 ${v.replacements} · 退静音 ${v.mutedFallbacks} · 手动恢复 ${v.manual}`,
    ...v.videoSwitches ? [
      `换帖视频首试 ${v.videoSwitches} · 帧前进 ${v.frameAdvances} · 时钟前进 ${v.clockAdvances}`
        + (pending ? ` · 待测 ${pending}` : ''),
      ...interrupted.length ? [incompleteProgress + interrupted.map(([why, n]) =>
        interruptedBy[why as keyof typeof interruptedBy] + ' ' + n).join(' · ')] : []
    ] : []
  ]
}
