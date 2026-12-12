// Storage can be blocked or full. Keep the current session usable either way.
export function readPreference(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

export function writePreference(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    // The in-memory setting still applies.
  }
}
