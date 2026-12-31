import type { RegionTimes } from '../photo/decode'
import type { VideoTrace, VideoPhase } from './videoTrace'

// Real-device measurement. Samples hold timings and geometry, never media
// identifiers, addresses or titles, so a copied report is safe to share.
export type SampleKind = 'image' | 'direct' | 'redgifs' | 'embed'

/** One finished patch, with screen pixels per original pixel and the visible centre. */
export type DetailSample = RegionTimes & {
  ms: number; path: PhotoPath; fit: boolean; scale: number; x: number; y: number; denominator: number
  canvas?: { width: number; height: number; index: number; count: number }
  ordinal?: number
  failed?: number; browser?: number
}

export type SwitchInput = 'touch' | 'wheel' | 'keyboard' | 'button'
export type SwitchContext = {
  scope: 'post' | 'gallery'
  direction: 'next' | 'previous'
  input: SwitchInput
  from: 'image' | 'video'
  viewport: string
}

/** The initial attempt supplies the timings for switch statistics. */
export interface Sample extends Attempt {
  sequence?: number
  context?: SwitchContext
  handoff?: number
  retries?: number
  recoveries?: number
  retry?: Attempt
  ended?: boolean
}

/** All times are relative to this attempt, including manual recovery. */
export interface Attempt {
  kind: SampleKind
  /** A decoded element or image was ready when the switch committed. */
  prepared: boolean
  /** First thing on screen other than the empty background. */
  content?: number
  /** First presented video frame, or the image becoming available. */
  frame?: number
  /** Elapsed wait at failure, interruption or live snapshot, without a frame. */
  loadingMs?: number
  /** The cover left after the player presented on top. */
  revealed?: number
  revealBackground?: boolean
  spinner: boolean
  /** One prompt is counted in the phase in which it first appeared. */
  frameSpinners?: number
  bufferSpinners?: number
  phase?: VideoPhase
  intervention?: { reason: 'manual' | 'pause' | 'seek'; beforeContent: boolean }
  manual?: number
  mutedFallback?: boolean
  trace?: VideoTrace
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
  qualityReset?: boolean
  playbackFailed?: boolean
  background?: boolean
  /** Stages already complete at the first hide while awaiting a frame. */
  visibleThrough?: 'handoff' | 'content'
  frameSource?: 'presented' | 'data'
  seeks?: number
  seekMs?: number
  stallMs?: number
  /** Foreground wait between presentation and removal of its own cover. */
  frameWaits?: number
  frameWaitMs?: number
  /** Buffering episodes after the cover left, excluding seeking. */
  stalls: number
  sound?: {
    prepare?: number; ready?: number; takeover?: number; background?: boolean
    changes: number; fallback: Record<string, number>; jumps: number; following?: number
    failure?: string; failedAt?: number
    failures?: Record<string, number>; takeovers?: number
  }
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
  details?: DetailSample[]
  detailCount?: number
  slowestDetail?: number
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

export const round = (value: number, digits = 1) => Math.round(value * 10 ** digits) / 10 ** digits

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
export const KIND_LABEL: Record<SampleKind, string> = { image: '图片', direct: '直链', redgifs: 'Redgifs', embed: '嵌入' }
export const OUTCOME_LABEL = { failed: '失败', unavailable: '不可用' } as const

export function latest(sample: Sample): Attempt {
  return sample.retry ?? sample
}

function isLive(sample: Sample, attempt: Attempt = sample) {
  return !sample.ended && latest(sample) === attempt && !attempt.outcome && !attempt.playbackFailed
}

export function attention(sample: Sample) {
  const issues = []
  if (sample.playbackFailed) issues.push('播放故障')
  if (sample.background || sample.revealBackground || sample.sound?.background) issues.push('跨后台')
  if (sample.qualityReset) issues.push('帧数重置')
  if (sample.outcome) issues.push(OUTCOME_LABEL[sample.outcome])
  if (sample.stalls) issues.push('卡顿')
  if (sample.spinner) issues.push('转圈')
  if (sample.frameSpinners || sample.bufferSpinners) issues.push('缓冲提示')
  // Keep past refusals in the issue filter without telling someone to
  // press play again after they have already recovered or left the clip.
  if (sample.mutedFallback && isLive(sample)) issues.push('退静音')
  else if (sample.mutedFallback || sample.trace?.mutedFallbacks) issues.push('曾尝试静音')
  if (sample.phase === 'manual' && isLive(sample)) issues.push('需点按')
  else if (sample.manual && sample.phase === 'playing') issues.push('手动恢复')
  else if (sample.phase === 'manual' || sample.manual || sample.trace?.prompt) issues.push('曾需点按')
  if (sample.sound?.failures) issues.push('音轨失败')
  if (sample.longFrames) issues.push('长帧')
  if (sample.dropped) issues.push('丢帧')
  if (sample.failure) issues.push('直读失败')
  return issues.join('、')
}

export function playbackLabel(attempt: Attempt) {
  if (attempt.playbackFailed || attempt.outcome || !attempt.phase) return
  const status = {
    loading: '等待画面', playing: '播放中', buffering: '正在缓冲', manual: '等待点按',
    paused: '已暂停', seeking: '正在定位', waiting: attempt.frameSource === 'data' ? '就绪，等待播放' : '已出帧，等待播放'
  }[attempt.phase]
  return attempt.mutedFallback ? status + ' · 已退静音' : status
}

export function resultLabel(sample: Sample, live: boolean) {
  if (sample.retry) {
    const retry = sample.retry
    if (retry.playbackFailed) return '播放故障'
    if (retry.outcome) return '重试' + OUTCOME_LABEL[retry.outcome]
    if (retry.frame !== undefined) return (retry.frameSource === 'data' ? '恢复就绪 ' : '恢复 ') + retry.frame + ' ms'
    return live ? '重试中' : '重试中断'
  }
  if (sample.playbackFailed) return '播放故障'
  if (sample.outcome) return OUTCOME_LABEL[sample.outcome]
  if (sample.frame !== undefined) return (sample.frameSource === 'data' ? '就绪 ' : '') + sample.frame + ' ms'
  return live ? '等待中' : '已中断'
}

function describeStage(sample: Sample) {
  if (sample.prepared || !sample.stage) return
  if (sample.stage === 'idle') return '未开始'
  const label = { download: '下载中', decode: '解码中', ready: '已解码' }[sample.stage]
  const share = sample.stage === 'download' && sample.received !== undefined ? ` ${sample.received}%` : ''
  return `${label}${share}·${sample.warmed ?? 0}`
}

export const PATH_LABEL: Record<PhotoPath, string> = { region: '分块', browser: '浏览器' }
export const REASON_LABEL: Record<PhotoReason, string> = { read: '读不到原文件', format: '编码不支持分块', worker: '无 Worker', error: '分块失败' }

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

export function slowest(details: DetailSample[]) {
  return details.reduce((max, patch) => Math.max(max, patch.ms), 0)
}

function describeDetails({ details, detailCount, slowestDetail }: Attempt) {
  if (!details?.length) return
  const first = details[0]
  const label = details.some(patch => patch.path !== first.path) ? '分块转浏览器' : PATH_LABEL[first.path]
  if (details.length === 1) return `细节 ${label} ${first.ms}`
  return `细节 ${label} 首 ${first.ms} 慢 ${slowestDetail ?? slowest(details)} 共 ${detailCount ?? details.length}${detailCount && detailCount > details.length ? `（保留 ${details.length}）` : ''}`
}

export const LOOKUP_LABEL = { none: '未发', pending: '查询中', failed: '失败过', empty: '无文件' } as const

function describeLookup(sample: Sample) {
  if (sample.known !== false) return
  if (!sample.lookup) return '待查'
  const waited = sample.lookup === 'pending' ? `·${sample.waited ?? 0}` : ''
  return `待查 ${LOOKUP_LABEL[sample.lookup]}${waited}`
}

export function soundCounts(samples: NonNullable<Sample['sound']>[]) {
  const reasons = new Map<string, number>()
  let changes = 0, jumps = 0, following = 0, fallback = 0
  for (const sound of samples) {
    changes += sound.changes
    jumps += sound.jumps
    following += sound.following ?? 0
    for (const [key, count] of Object.entries(sound.fallback)) {
      reasons.set(key, (reasons.get(key) ?? 0) + count)
      fallback += count
    }
  }
  const why = [...reasons].map(([key, count]) => key + ' ' + count).join(' ')
  return `降级 ${fallback}/${changes}${why ? `（${why}）` : ''} 硬跳 ${jumps}（跟随 ${following}，接管后 ${jumps - following}）`
}

function describeAttempt(sample: Attempt, live: boolean) {
  const parts = [KIND_LABEL[sample.kind], sample.prepared ? '已备' : '未备']
  const stage = describeStage(sample)
  if (stage) parts.push(stage)
  if (sample.ready !== undefined) parts.push(`r${sample.ready}·${sample.ahead ?? '—'}s`)
  const lookup = describeLookup(sample)
  if (lookup) parts.push(lookup)
  if (sample.cover === false) parts.push('无封面')
  if (sample.lookupTime !== undefined) parts.push(`查 ${sample.lookupTime}`)
  if (sample.content !== undefined) parts.push(`见 ${sample.content}`)
  if (sample.frame !== undefined) parts.push(`${sample.kind === 'image' ? '图' : sample.frameSource === 'data' ? '就绪' : '帧'} ${sample.frame}`)
  if (sample.revealed !== undefined) parts.push(`撤 ${sample.revealed}`)
  const file = describeFile(sample)
  if (file) parts.push(file)
  const details = describeDetails(sample)
  if (details) parts.push(details)
  if (sample.sound) parts.push(sample.sound.ready === undefined ? '声音未备' : '声音 ' + sample.sound.ready, soundCounts([sample.sound]))
  if (sample.sound?.takeovers) parts.push(`累计接管 ${sample.sound.takeovers} 次`)
  if (sample.sound?.failures)
    parts.push('音轨失败 ' + Object.entries(sample.sound.failures).map(([why, count]) => why + ' ' + count).join(' '))
  if (sample.sound?.failure) parts.push(`本次音轨失败于 ${sample.sound.failedAt} ms`)
  if (sample.stalls) parts.push(`卡 ${sample.stalls}`)
  if (sample.spinner) parts.push('转圈')
  if (sample.frameSpinners) parts.push(`首帧后提示 ${sample.frameSpinners}`)
  if (sample.bufferSpinners) parts.push(`缓冲提示 ${sample.bufferSpinners}`)
  if (sample.frameWaits) parts.push(`撤前等待 ${sample.frameWaits} 次·${sample.frameWaitMs ?? 0} ms`)
  if (sample.phase === 'manual') parts.push(live ? '等待点按' : '曾需点按')
  if (sample.mutedFallback) parts.push(live ? '已退静音' : '曾尝试静音')
  if (sample.intervention)
    parts.push('首帧前干预（' + { pause: '暂停', seek: '定位', manual: '等待点按' }[sample.intervention.reason] + '）')
  if (sample.manual && !sample.trace) parts.push(`手动恢复 ${sample.manual} 次`)
  if (sample.longFrames) parts.push(`长帧 ${sample.longFrames}·${sample.worstFrame}`)
  if (sample.presented) parts.push(`丢 ${sample.dropped ?? 0}/${sample.presented}`)
  if (sample.outcome) parts.push(OUTCOME_LABEL[sample.outcome])
  if (sample.loadingMs !== undefined) parts.push(`等待 ${sample.loadingMs} ms`)
  if (sample.frameSource === 'data') parts.push('数据就绪回退')
  if (sample.playbackFailed) parts.push('播放故障')
  if (sample.background) parts.push('跨后台')
  if (sample.revealBackground) parts.push('撤封面跨后台')
  if (sample.sound?.background) parts.push('声音跨后台')
  if (sample.qualityReset) parts.push('帧数重置')
  if (sample.stalls && sample.stallMs !== undefined) parts.push(`停顿 ${sample.stallMs} ms`)
  if (sample.seeks) parts.push(`定位 ${sample.seeks} 次·${sample.seekMs ?? 0} ms`)
  return parts.join(' ')
}

export const INPUT_LABEL: Record<SwitchInput, string> = { touch: '触摸', wheel: '滚轮', button: '按钮', keyboard: '键盘' }
export const SCOPE_LABEL = { post: '跨帖', gallery: '帖内' }

export function describeSample(sample: Sample) {
  const parts = [describeAttempt(sample, isLive(sample))]
  if (sample.handoff !== undefined) parts.push('交接 ' + sample.handoff)
  const context = sample.context
  if (context) {
    const source = context.from === 'video' ? '视频' : '图片'
    const target = sample.kind === 'image' ? '图片' : '视频'
    parts.push(SCOPE_LABEL[context.scope], context.direction === 'next' ? '前进' : '返回',
      INPUT_LABEL[context.input], `${source}→${target}`, context.viewport)
  }
  if (sample.retry) {
    if (sample.outcome) parts.push('首次' + OUTCOME_LABEL[sample.outcome])
    parts.push(`重试 ${sample.retries} 次`)
    if (sample.recoveries) parts.push(`已恢复 ${sample.recoveries} 次`)
    parts.push('最近重试', describeAttempt(sample.retry, isLive(sample, sample.retry)))
    if (!sample.retry.outcome && sample.retry.frame === undefined) parts.push(sample.ended ? '重试中断' : '重试中')
  } else if (sample.sequence !== undefined && sample.frame === undefined && !sample.outcome) {
    parts.push(sample.ended ? '已中断' : '等待中')
  }
  return parts.join(' ')
}
