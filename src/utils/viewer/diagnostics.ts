// Real-device measurement. Samples hold timings and counts only, never media
// identifiers, addresses or titles, so a copied report is safe to share.
const KEY = 'redditMatrix:debug'

type FlagStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/** `?debug=1` turns measurement on for this tab, `?debug=0` turns it off. */
export function readDiagnosticsFlag(search: string, store?: FlagStore) {
  const flag = new URLSearchParams(search).get('debug')
  try {
    if (flag === '1') store?.setItem(KEY, '1')
    else if (flag === '0') store?.removeItem(KEY)
    return flag === '1' || (flag !== '0' && store?.getItem(KEY) === '1')
  } catch {
    return flag === '1'
  }
}

let enabled: boolean | undefined

/** Read once at startup, before a route change drops the query. */
export function diagnosticsEnabled() {
  if (enabled !== undefined) return enabled
  let store: FlagStore | undefined
  try {
    store = sessionStorage
  } catch { /* storage unavailable */ }
  enabled = typeof location !== 'undefined' && readDiagnosticsFlag(location.search, store)
  return enabled
}

export type SampleKind = 'image' | 'direct' | 'redgifs' | 'embed'

/** One committed post switch. Times are milliseconds after the commit. */
export interface Sample {
  kind: SampleKind
  /** A decoded element or image was ready when the switch committed. */
  prepared: boolean
  /** First thing on screen other than the empty background. */
  content?: number
  /** First presented video frame, or the image becoming available. */
  frame?: number
  /** The cover left after the player presented on top. */
  revealed?: number
  spinner: boolean
  /** Animation frames over 50 ms during the first second. */
  longFrames: number
  worstFrame: number
  /** Video frames dropped and presented while the post stayed current. */
  dropped?: number
  presented?: number
  /** readyState and seconds buffered past the playhead of the handed-over element. */
  ready?: number
  ahead?: number
  /** Redgifs only: whether the file address was already known. */
  known?: boolean
  /** Video only: whether a cover address existed. */
  cover?: boolean
  /** `waiting` events after the cover left. */
  stalls: number
  outcome?: 'failed' | 'unavailable'
  /** Image only: how far its preparation got before the switch. */
  stage?: 'idle' | 'download' | 'decode' | 'ready'
  /** Percent of the file received and milliseconds since its transfer began. */
  received?: number
  warmed?: number
  /** Image only: the original, in MB and megapixels, and its stage durations. */
  size?: number
  pixels?: number
  format?: string
  download?: number
  decode?: number
  /** Image only: why its bytes could not be read, and the host category. */
  failure?: string
  host?: string
  /** Image only: which decoder made the screen-sized picture, why the browser did, and where its time went. */
  path?: PhotoPath
  reason?: PhotoReason
  queue?: number
  load?: number
  compute?: number
  encode?: number
  /** Image only: milliseconds for each zoomed detail patch, and the decoder of the latest one. */
  details?: number[]
  detailPath?: PhotoPath
  /** Redgifs only: the address lookup when the switch committed, and how long it took. */
  lookup?: 'none' | 'pending' | 'failed' | 'empty'
  waited?: number
  lookupTime?: number
}

/** A Redgifs address lookup, from `performance.now()`. */
export type LookupTimes = { started: number; finished?: number; failed?: boolean }

export function lookupHandover(times: LookupTimes | undefined, now: number): Pick<Sample, 'lookup' | 'waited'> {
  if (!times) return { lookup: 'none' }
  if (times.finished === undefined) return { lookup: 'pending', waited: Math.round(now - times.started) }
  return { lookup: times.failed ? 'failed' : 'empty' }
}

export function lookupOutcome(times: LookupTimes | undefined): Pick<Sample, 'lookupTime'> {
  if (times?.finished === undefined || times.failed) return {}
  return { lookupTime: Math.round(times.finished - times.started) }
}

export type PhotoPath = 'region' | 'browser'
export type PhotoReason = 'read' | 'format' | 'worker' | 'error'

/** Stage times of an image transfer, from `performance.now()`. */
export type PhotoStages = {
  requested?: number
  received?: number
  expected?: number
  downloaded?: number
  size?: number
  pixels?: number
  format?: string
  failure?: string
  host?: string
  decoding?: number
  decoded?: number
  path?: PhotoPath
  reason?: PhotoReason
  started?: number
  work?: { load: number; decode: number; encode: number }
  /** A transfer is running, or a decoded result is held. */
  active: boolean
  ready: boolean
}

const round = (value: number, digits = 1) => Math.round(value * 10 ** digits) / 10 ** digits

/** Where an image stood when the switch committed. */
export function photoHandover(stages: PhotoStages | undefined, now: number): Pick<Sample, 'stage' | 'received' | 'warmed'> {
  const warmed = stages?.requested === undefined ? undefined : Math.round(now - stages.requested)
  if (stages?.ready) return { stage: 'ready', warmed }
  if (!stages?.active || warmed === undefined) return { stage: 'idle' }
  if (stages.downloaded === undefined) {
    const received = stages.expected ? Math.round(100 * (stages.received ?? 0) / stages.expected) : undefined
    return { stage: 'download', received, warmed }
  }
  return { stage: 'decode', warmed }
}

/** Size and stage durations once the image is shown. */
export function photoOutcome(stages: PhotoStages | undefined): Pick<Sample, 'size' | 'pixels' | 'format' | 'download' |
  'decode' | 'failure' | 'host' | 'path' | 'reason' | 'queue' | 'load' | 'compute' | 'encode'> {
  if (!stages) return {}
  const { requested, downloaded, decoding, decoded, size, pixels, format, failure, host, path, reason, started, work } = stages
  return {
    ...path ? { path } : {},
    ...path === 'browser' && reason ? { reason } : {},
    ...path === 'region' && decoding !== undefined && started !== undefined ? { queue: Math.round(started - decoding) } : {},
    ...path === 'region' && work
      ? { load: Math.round(work.load), compute: Math.round(work.decode), encode: Math.round(work.encode) } : {},
    ...failure && downloaded === undefined ? { failure, host } : {},
    ...size ? { size: round(size / 1024 / 1024) } : {},
    ...pixels ? { pixels: round(pixels / 1e6) } : {},
    ...format ? { format } : {},
    ...requested !== undefined && downloaded !== undefined ? { download: Math.round(downloaded - requested) } : {},
    ...decoding !== undefined && decoded !== undefined && decoded >= decoding ? { decode: Math.round(decoded - decoding) } : {}
  }
}

export const LONG_FRAME_MS = 50
const KIND_LABEL: Record<SampleKind, string> = { image: '图片', direct: '直链', redgifs: 'Redgifs', embed: '嵌入' }
const OUTCOME_LABEL = { failed: '失败', unavailable: '不可用' } as const

function percentile(values: number[], rank: number) {
  if (!values.length) return undefined
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.ceil(rank * sorted.length) - 1)]
}

type Measured = 'content' | 'frame' | 'revealed' | 'size' | 'download' | 'decode' | 'lookupTime' | 'queue' | 'compute'

function spread(samples: Sample[], key: Measured | ((sample: Sample) => number | undefined)) {
  const read = typeof key === 'function' ? key : (sample: Sample) => sample[key]
  const values = samples.map(read).filter((value): value is number => value !== undefined)
  const middle = percentile(values, 0.5)
  return middle === undefined ? '-' : `${middle}/${percentile(values, 0.9)}`
}

function describeStage(sample: Sample) {
  if (sample.prepared || !sample.stage) return
  if (sample.stage === 'idle') return '未开始'
  const label = { download: '下载中', decode: '解码中', ready: '已解码' }[sample.stage]
  const share = sample.stage === 'download' && sample.received !== undefined ? ` ${sample.received}%` : ''
  return `${label}${share}·${sample.warmed ?? 0}`
}

const PATH_LABEL: Record<PhotoPath, string> = { region: '分块', browser: '浏览器' }
const REASON_LABEL: Record<PhotoReason, string> = { read: '读不到原文件', format: '编码不支持分块', worker: '无 Worker', error: '分块失败' }

function decodeParts(sample: Sample) {
  if (sample.path === 'browser') return sample.reason && sample.reason !== 'read' ? `（${REASON_LABEL[sample.reason]}）` : ''
  const parts = [['等', sample.queue], ['载', sample.load], ['算', sample.compute], ['编', sample.encode]] as const
  const known = parts.filter(([, value]) => value !== undefined).map(([label, value]) => `${label} ${value}`)
  return known.length ? `（${known.join(' ')}）` : ''
}

function describeFile(sample: Sample) {
  if (sample.size === undefined && sample.download === undefined && sample.decode === undefined && !sample.failure) return
  const file = [sample.size !== undefined && `${sample.size}MB`, sample.pixels !== undefined && `${sample.pixels}MP`, sample.format]
    .filter(Boolean).join('·')
  // After a failed read the browser downloads and decodes the image itself.
  const browser = !!sample.failure || sample.path === 'browser'
  return [file && `原文件 ${file}`, sample.failure && `直读失败 ${sample.failure}·${sample.host ?? 'other'}`,
    sample.download !== undefined && `下 ${sample.download}`,
    sample.decode !== undefined && `${browser ? '浏览器' : '解'} ${sample.decode}${decodeParts(sample)}`].filter(Boolean).join(' ')
}

function describeDetails(sample: Sample) {
  const times = sample.details
  if (!times?.length) return
  const label = sample.detailPath ? `${PATH_LABEL[sample.detailPath]} ` : ''
  if (times.length === 1) return `细节 ${label}${times[0]}`
  return `细节 ${label}首 ${times[0]} 慢 ${Math.max(...times)} 共 ${times.length}`
}

const LOOKUP_LABEL = { none: '未发', pending: '查询中', failed: '失败过', empty: '无文件' } as const

function describeLookup(sample: Sample) {
  if (sample.known !== false) return
  if (!sample.lookup) return '待查'
  const waited = sample.lookup === 'pending' ? `·${sample.waited ?? 0}` : ''
  return `待查 ${LOOKUP_LABEL[sample.lookup]}${waited}`
}

export function describeSample(sample: Sample) {
  const parts = [KIND_LABEL[sample.kind], sample.prepared ? '已备' : '未备']
  const stage = describeStage(sample)
  if (stage) parts.push(stage)
  if (sample.ready !== undefined) parts.push(`r${sample.ready}·${sample.ahead ?? 0}s`)
  const lookup = describeLookup(sample)
  if (lookup) parts.push(lookup)
  if (sample.cover === false) parts.push('无封面')
  if (sample.lookupTime !== undefined) parts.push(`查 ${sample.lookupTime}`)
  if (sample.content !== undefined) parts.push(`见 ${sample.content}`)
  if (sample.frame !== undefined) parts.push(`${sample.kind === 'image' ? '图' : '帧'} ${sample.frame}`)
  if (sample.revealed !== undefined) parts.push(`撤 ${sample.revealed}`)
  const file = describeFile(sample)
  if (file) parts.push(file)
  const details = describeDetails(sample)
  if (details) parts.push(details)
  if (sample.stalls) parts.push(`卡 ${sample.stalls}`)
  if (sample.spinner) parts.push('转圈')
  if (sample.longFrames) parts.push(`长帧 ${sample.longFrames}·${sample.worstFrame}`)
  if (sample.presented) parts.push(`丢 ${sample.dropped ?? 0}/${sample.presented}`)
  if (sample.outcome) parts.push(OUTCOME_LABEL[sample.outcome])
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
      ...detailed.length ? [`细节首块 ${spread(detailed, sample => sample.details?.[0])}，最慢 ${spread(detailed,
        sample => sample.details && Math.max(...sample.details))}`] : [],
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
      + '细节=放大或 1:1 时从原文件解码可见区域的毫秒（分块或浏览器、首块、最慢、块数）。',
    ...summarize(samples),
    '',
    ...samples.map(describeSample)
  ].join('\n')
}
