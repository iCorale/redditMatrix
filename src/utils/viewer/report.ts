import {
  describeSample, KIND_LABEL, LOOKUP_LABEL, OUTCOME_LABEL, PATH_LABEL, REASON_LABEL, round, slowest, soundCounts,
  type DetailSample, type Sample, type SampleKind
} from './diagnostics'

function percentile(values: number[], rank: number) {
  if (!values.length) return undefined
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.ceil(rank * sorted.length) - 1)]
}

export function frameStats(group: Sample[]) {
  const times = group.flatMap(s => s.frame === undefined ? [] : [s.frame])
  return { times, median: percentile(times, 0.5), p90: percentile(times, 0.9) }
}

type Measured = 'content' | 'frame' | 'revealed' | 'size' | 'download' | 'decode' | 'lookupTime' | 'queue' | 'compute'

function spread(samples: Sample[], key: Measured | ((sample: Sample) => number | undefined)) {
  const read = typeof key === 'function' ? key : (sample: Sample) => sample[key]
  const values = samples.map(read).filter((value): value is number => value !== undefined)
  const middle = percentile(values, 0.5)
  return middle === undefined ? '-' : `${middle}/${percentile(values, 0.9)}`
}

export function describePatch(patch: DetailSample, index: number) {
  const { path, scale, x, y, ms, work, worker, denominator } = patch
  const zoom = scale === 1 ? '1:1' : `原图${round(scale * 100)}%`
  const parts = [`  #${index + 1} ${PATH_LABEL[path]} ${patch.fit ? '适屏 ' : ''}${zoom} 中心 ${round(x * 100)}%,${round(y * 100)}% 总 ${ms}`]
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
  }
  return parts.join(' ')
}

/** Medians and 90th percentiles per media kind, in milliseconds. */
export function summarize(samples: readonly Sample[]) {
  const lines: string[] = []
  for (const kind of Object.keys(KIND_LABEL) as SampleKind[]) {
    const group = samples.filter(sample => sample.kind === kind)
    if (!group.length) continue
    const dropped = group.reduce((sum, sample) => sum + (sample.dropped ?? 0), 0)
    const presented = group.reduce((sum, sample) => sum + (sample.presented ?? 0), 0)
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
    lines.push([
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
        sample => sample.details && slowest(sample.details))}`] : [],
      ...sounds.length ? [`声音已备 ${sounds.filter(s => s.ready !== undefined).length}/${sounds.length}，耗时 ${spread(group, s => s.sound?.ready)}`,
        soundCounts(sounds)] : [],
      `转圈 ${group.filter(sample => sample.spinner).length}`,
      `长帧 ${group.reduce((sum, sample) => sum + sample.longFrames, 0)}`,
      `卡 ${group.reduce((sum, sample) => sum + sample.stalls, 0)}`,
      ...presented ? [`丢 ${dropped}/${presented}`] : [],
      ...(['failed', 'unavailable'] as const).filter(outcome => count(sample => sample.outcome === outcome))
        .map(outcome => `${OUTCOME_LABEL[outcome]} ${count(sample => sample.outcome === outcome)}`)
    ].join('，'))
  }
  return lines
}

export function diagnosticsReport(samples: readonly Sample[], environment: string) {
  return [
    `redditMatrix 换帖测量 · ${environment}`,
    '中位/P90 毫秒，从提交换帖起算。见=首个画面（预备帧、封面或首帧），帧=视频首帧上屏，图=图片可用，'
      + '撤=封面从视频下方移除，转圈=出现中央加载提示，长帧=头 1 秒超过 50 毫秒的帧，丢=停留期间丢帧/总帧。'
      + 'r=交接时 readyState·播放点后已缓冲秒数，待查=Redgifs 文件地址尚未查到，卡=撤封面后等待数据次数。'
      + '待查后注明当时查询状态（未发、查询中·已等毫秒、失败过、无文件），查=这次地址查询毫秒。'
      + '图片未备时记交接时进度（未开始、下载中 百分比·已下载毫秒、解码中、已解码），原文件=下载的文件 MB·百万像素·格式，下=下载毫秒。'
      + '灯箱平时显示由原文件生成的适屏画面，解=生成它的毫秒，括号里是分块解码器的等=排队、载=启动并载入文件、算=解码计算、编=编码成图片。'
      + '浏览器=改由浏览器解码整图的毫秒，括号里是原因。直读失败=读不到原文件的原因·图床，之后由浏览器自己下载解码。'
      + '细节=每次请求局部细节到绘制提交的毫秒（首块、最慢、块数，含适屏自动补细节）。',
    ...samples.some(sample => sample.sound) ? ['声音=换帖到音轨备好的毫秒数，降级=临时关音轨次数/开声变速次数，硬跳=重新对位次数。'] : [],
    ...samples.some(sample => sample.details?.length) ? [
      '逐块明细按完成顺序排列。倍率按屏幕物理像素与原图像素之比计算，中心为请求时可见区域的横、纵百分比。'
      + 'JPEG 调度去程到 Worker 开始处理，含首次启动，回程含位图传回和主线程等待。载入含实例化与文件复制，准备含解码器初始化，跳行为跳至采样起行的耗时，'
      + '解码含缩放，像素为复制局部像素，位图含旋转，绘制为画布提交。起行按文件方向和采样尺寸从 0 算，含预留边缘。索引命中为实际跳过的采样行数，可能只覆盖部分。'
      + '沿用为复用上块画布的面积比例，斜移列出两条补边的起行，耗时合计。浏览器记录等待原图和定位耗时。各段独立取整，不含屏幕合成。'
    ] : [],
    ...summarize(samples),
    '',
    ...samples.flatMap(sample => [describeSample(sample), ...sample.details?.map(describePatch) ?? []])
  ].join('\n')
}
