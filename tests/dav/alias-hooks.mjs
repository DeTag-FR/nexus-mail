// Résout les alias Vite pour tester les modules purs sans DOM :
// '@/core/format' → module minimal ; '@shared/xxx' → src/shared/xxx.ts
export async function resolve(spec, ctx, next) {
  if (spec === '@/core/format') return { url: new URL('./format-stub.mjs', import.meta.url).href, shortCircuit: true }
  if (spec.startsWith('@shared/')) return { url: new URL(`../../src/shared/${spec.slice(8)}.ts`, import.meta.url).href, shortCircuit: true }
  try {
    return await next(spec, ctx)
  } catch (e) {
    // Modules de l'interface (résolution « Bundler » de Vite) : import relatif sans extension → fichier .ts
    if (e?.code === 'ERR_MODULE_NOT_FOUND' && /^\.\.?\//.test(spec) && !/\.[cm]?[jt]sx?$/.test(spec)) return next(`${spec}.ts`, ctx)
    throw e
  }
}
