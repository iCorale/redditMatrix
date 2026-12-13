// Only saved search terms are matched. Keep history order within each tier.
export function matchHistory(history: readonly string[], input: string): readonly string[] {
  const pattern = input.trim().toLowerCase()
  if (!pattern) return history
  const limit = 20
  const tiers: string[][] = [[], [], [], []]
  for (const term of history) {
    const text = term.toLowerCase()
    let tier = 0
    if (text === pattern) tier = 0
    else if (text.startsWith(pattern)) tier = 1
    else if (text.includes(pattern)) tier = 2
    else if (isSubsequence(text, pattern)) tier = 3
    else continue
    if (tiers[tier].length < limit) tiers[tier].push(term)
  }
  return tiers.flat().slice(0, limit)
}

function isSubsequence(text: string, pattern: string) {
  let offset = 0
  for (const letter of pattern) {
    const found = text.indexOf(letter, offset)
    if (found === -1) return false
    offset = found + letter.length
  }
  return true
}
