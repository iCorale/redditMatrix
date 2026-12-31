import { readPreference, writePreference } from '@utils/preferences'
import type { ColumnMode } from '@utils/photo/window'

export const columnOptions = [
  { value: 'auto', label: '自动' },
  { value: 'single', label: '单列' },
  { value: 'double', label: '双列' }
] as const

const key = 'redditMatrix:grid-columns'
const saved = readPreference(key)
let value = $state<ColumnMode>(columnOptions.find(option => option.value === saved)?.value ?? 'auto')

// The toolbar and settings change only the layout, never album membership.
export const gridColumns = {
  get value() { return value },
  set(next: ColumnMode) {
    value = next
    writePreference(key, next)
  }
}
