import { relative, sep } from 'node:path'

// Use the compiled graph. Vite has already resolved aliases, transformed
// Svelte and removed type-only imports, including the viewer component type.
const layers = ['utils', 'store', 'components', 'pages']
export function checkArchitecture(graph) {
  const visited = new Set()
  const stack = new Set()
  function visit(file) {
    if (stack.has(file)) {
      const path = [...stack, file]
      throw Error('Circular import: ' + path.slice(path.indexOf(file)).join(' -> '))
    }
    if (visited.has(file)) return
    stack.add(file)
    const layer = layers.indexOf(file.split('/')[0])
    for (const target of graph.get(file)) {
      const dependency = layers.indexOf(target.split('/')[0])
      if (layer >= 0 && (dependency < 0 || dependency > layer)) {
        throw Error('Invalid dependency: ' + file + ' -> ' + target)
      }
      visit(target)
    }
    stack.delete(file)
    visited.add(file)
  }
  for (const file of graph.keys()) visit(file)
}

export function architecturePlugin() {
  return {
    name: 'check-architecture',
    apply: 'build',
    buildEnd(error) {
      if (error) return
      const files = new Map()
      for (const id of this.getModuleIds()) {
        if (!/\.(?:[cm]?[jt]s|svelte)$/.test(id) || id.includes('\0')) continue
        const name = relative('src', id).split(sep).join('/')
        if (!name.startsWith('../')) files.set(id, name)
      }
      const graph = new Map()
      for (const [id, name] of files) {
        const info = this.getModuleInfo(id)
        const dependencies = [...info.importedIds, ...info.dynamicallyImportedIds]
        graph.set(name, dependencies.filter(dep => files.has(dep)).map(dep => files.get(dep)))
      }
      if (!graph.get('main.ts')?.includes('App.svelte')) throw Error('Build graph has no app entry')
      checkArchitecture(graph)
    }
  }
}
