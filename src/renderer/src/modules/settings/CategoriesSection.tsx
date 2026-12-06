import { Pencil, Plus, Trash2 } from 'lucide-react'
import type { EventCategory } from '@shared/types'
import { useApp, useSettings } from '@/core/store'
import { Button, IconButton } from '@/ui'
import { CATEGORY_PALETTE } from '@/modules/calendar/layout'
import { openCategoryDialog } from '@/modules/calendar/CategoryDialog'
import { t } from './i18n'

/** Catégories d'événements : nom (propriété CATEGORIES des événements) et couleur, propre à Nexus */
export function CategoriesSection() {
  const { categories, defaultCategory } = useSettings().calendar
  const update = useApp((st) => st.updateSettings)
  const save = (next: EventCategory[], nextDefault = defaultCategory): void => {
    // La catégorie par défaut suit les renommages et disparaît avec sa catégorie
    const stillThere = next.some((c) => c.name.toLowerCase() === nextDefault.toLowerCase())
    void update({ calendar: { categories: next, defaultCategory: stillThere ? nextDefault : '' } })
  }
  const isDefault = (c: EventCategory): boolean => !!defaultCategory && c.name.toLowerCase() === defaultCategory.toLowerCase()
  const others = (i: number): string[] => categories.filter((_, j) => j !== i).map((c) => c.name)
  const add = async (): Promise<void> => {
    const created = await openCategoryDialog({
      title: t.catNew,
      suggestedColor: CATEGORY_PALETTE[categories.length % CATEGORY_PALETTE.length],
      taken: categories.map((c) => c.name)
    })
    if (created) save([...categories, created])
  }
  const edit = async (i: number): Promise<void> => {
    const next = await openCategoryDialog({ title: t.catEdit, category: categories[i], taken: others(i) })
    if (next) save(categories.map((c, j) => (j === i ? next : c)), isDefault(categories[i]) ? next.name : defaultCategory)
  }
  return (
    <section>
      <div className="settings-section-head">
        <h2>{t.catTitle}</h2>
        <Button icon={Plus} onClick={() => void add()}>{t.add}</Button>
      </div>
      <p className="faint" style={{ fontSize: 12, margin: '0 0 10px' }}>
        {t.catHelp}
      </p>
      {categories.length > 0 && (
        <div className="settings-rows">
          <div className="settings-row">
            <span>
              {t.catDefault}
              <div className="faint" style={{ fontSize: 12 }}>{t.catDefaultHint}</div>
            </span>
            <select className="select" value={categories.find(isDefault)?.name ?? ''} onChange={(e) => void update({ calendar: { defaultCategory: e.target.value } })}>
              <option value="">{t.catNone}</option>
              {categories.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          {categories.map((c, i) => (
            <div className="settings-row" key={`${c.name}-${i}`}>
              <div className="row grow" style={{ gap: 12 }}>
                <button className="cal-cat-dot" style={{ background: c.color }} title={t.changeColor} aria-label={t.colorOf(c.name)} onClick={() => void edit(i)} />
                <span className="truncate">{c.name}</span>
                {isDefault(c) && <span className="badge soft">{t.defaultBadge}</span>}
              </div>
              <div className="row" style={{ gap: 2 }}>
                <IconButton icon={Pencil} label={t.editName(c.name)} onClick={() => void edit(i)} />
                <IconButton icon={Trash2} label={t.deleteName(c.name)} onClick={() => save(categories.filter((_, j) => j !== i))} />
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
