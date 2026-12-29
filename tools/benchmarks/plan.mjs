// Each entry gets a fresh browser process. Round zero is warm-up except
// in the bare-order control, which starts with the first measured pair.
const engines = ['chromium', 'webkit']
const pair = baseFirst => baseFirst ? ['base', 'trial'] : ['trial', 'base']
const networks = slowFirst => slowFirst ? ['slow', 'normal'] : ['normal', 'slow']

function sample(name, script, engine, version = 'current', env = {}) {
  return { log: name + '.log', script, engine, version, env }
}

function* swipes() {
  const profiles = ['webkit:normal', 'chromium:slow', 'webkit:slow', 'chromium:normal']
  for (const batch of ['serial', 'order']) {
    for (let round = 0; round <= 6; round++) {
      for (let step = 0; step < profiles.length; step++) {
        const index = (round + step) % profiles.length
        const [engine, profile] = profiles[index].split(':')
        for (const version of pair((round + index) % 2 === (batch === 'serial' ? 0 : 1))) {
          yield sample(`${batch}/${engine}-${profile}-${version}-${round}`, 'sound/eight', engine, version, { PROFILE: profile })
        }
      }
    }
  }
}

function* startup() {
  const orders = ['bare-base-trial', 'trial-bare-base', 'base-trial-bare',
    'bare-trial-base', 'base-bare-trial', 'trial-base-bare']
  for (let round = 0; round <= 12; round++) {
    for (const profile of networks(round % 2 === 0)) {
      const index = (round + (profile === 'slow' ? 3 : 0)) % orders.length
      for (const version of orders[index].split('-')) {
        yield sample(`startup/${profile}-${version}-${round}`, 'sound/startup', 'webkit', version, { PROFILE: profile })
      }
    }
  }
  // Test whether the first fresh WebKit process after two Chromium runs
  // behaves differently from the second, even with no application code.
  for (let turn = 1; turn <= 6; turn++) {
    for (const profile of networks(turn % 2 === 1)) {
      const names = pair((profile === 'slow') === (turn % 2 === 1))
      for (const role of [...names, 'one', 'two']) {
        const name = `bare-order/${profile}-${turn}-${role}`
        yield names.includes(role)
          ? sample(name, 'sound/eight', 'chromium', role, { PROFILE: profile })
          : sample(name, 'sound/startup', 'webkit', 'bare', { PROFILE: profile })
      }
    }
  }
}

function* paired() {
  for (const suite of ['ux', 'webkit', 'chromium']) {
    for (const batch of ['release', 'reverse']) {
      for (let cycle = 0; cycle <= 6; cycle++) {
        for (const version of pair(cycle % 2 === (batch === 'release' ? 1 : 0))) {
          const name = `${batch}/${suite}-${version}-${cycle}`
          yield suite === 'ux'
            ? sample(name, 'experience', 'chromium', version, { MATRIX_UX_SAMPLES: '1' })
            : sample(name, 'muted/video-bench', suite, version, { REPEAT: '5', CYCLE: String(cycle) })
        }
      }
    }
    if (suite === 'ux') yield sample('first-only', 'muted/first-only', 'chromium', 'base')
  }
  yield sample('target-only', 'muted/target-only', 'chromium', 'base')
}

export function* plan(mode, engine = 'chromium') {
  switch (mode) {
    case 'video':
      if (!engines.includes(engine)) throw Error('MATRIX_BROWSER 请选择 chromium 或 webkit')
      yield sample('muted', 'muted/video-bench', engine, 'current', { REPEAT: '1', CYCLE: '0' })
      yield sample('sound', 'sound/eight', engine, 'current', { PROFILE: 'normal' })
      return
    case 'retention':
      for (const browser of engines) {
        yield sample('release-' + browser, 'retention/cycles', browser, 'current', { VISITS: '22' })
        yield sample('bare-' + browser, 'retention/bare', browser)
      }
      return
    case 'compare':
      yield* swipes()
      yield* startup()
      yield* paired()
      return
    default:
      throw Error('用法 pnpm run report:baseline video|retention|compare [--list]，compare 可加 --resume DIR')
  }
}
