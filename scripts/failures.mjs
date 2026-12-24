// Test reporter for the review: one line per failed test, so the summary names
// it without anyone opening the full log.
export default async function* (events) {
  for await (const { type, data } of events) {
    if (type !== 'test:fail' || data.details.error.failureType === 'subtestsFailed') continue
    const { message } = data.details.error.cause ?? data.details.error
    yield `- ${data.name} · \`${String(message ?? 'failed').replace(/[\s`]+/g, ' ').trim().slice(0, 200)}\`\n`
  }
}
