import { resolve } from 'node:path'

// Keep test totals with the failures. A clean exit can still mean every
// external parser test was skipped or the file was never discovered.
export default async function* (events) {
  for await (const { type, data } of events) {
    if (type === 'test:summary' && (!data.file || resolve(data.file) === resolve('tests/partial.test.mjs'))) {
      yield JSON.stringify([data.file ? 'parser' : 'total', data.counts]) + '\n'
    }
    if (process.env.MATRIX_TRACK_SCENES && (type === 'test:pass' || type === 'test:fail') && data.name.startsWith('[A')) {
      const status = type === 'test:fail' ? 'failed' : data.skip || data.todo ? 'skipped' : 'passed'
      yield JSON.stringify(['case', { file: data.file, name: data.name, engine: process.env.MATRIX_BROWSER, status }]) + '\n'
    }
    if (type !== 'test:fail' || data.details.error.failureType === 'subtestsFailed') continue
    const { message } = data.details.error.cause ?? data.details.error
    yield `- ${data.name} · \`${String(message ?? 'failed').replace(/[\s`]+/g, ' ').trim().slice(0, 200)}\`\n`
  }
}
