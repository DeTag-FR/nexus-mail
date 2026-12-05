// Résout les alias Vite pour tester les modules purs sans DOM :
// '@/core/format' → module minimal ; '@shared/xxx' → src/shared/xxx.ts
export async function resolve(spec, ctx, next) {
  if (spec === '@/core/format') return { url: new URL('./format-stub.mjs', import.meta.url).href, shortCircuit: true }
  if (spec.startsWith('@shared/')) return { url: new URL(`../../src/shared/${spec.slice(8)}.ts`, import.meta.url).href, shortCircuit: true }
  return next(spec, ctx)
}
