import { webValue } from './webValue.svelte'

export const backgrounds = {
  black: { label: '纯黑', rgb: '0 0 0' },
  dark: { label: '深灰', rgb: '47 48 52' },
  light: { label: '浅灰', rgb: '208 209 212' },
  white: { label: '纯白', rgb: '255 255 255' },
  checker: { label: '棋盘格', rgb: '0 0 0' }
}

export type Background = keyof typeof backgrounds
export const checks = 'repeating-conic-gradient(#d2d3d6 0 25%, #fff 0 50%) 0 0 / 20px 20px'
const preference = webValue<Background>('photo-backdrop', 'black', raw =>
  typeof raw === 'string' && Object.hasOwn(backgrounds, raw) ? raw as Background : 'black'
)

export const backdrop = {
  get value() { return preference.current },
  get rgb() { return backgrounds[preference.current].rgb },
  set: preference.set
}
