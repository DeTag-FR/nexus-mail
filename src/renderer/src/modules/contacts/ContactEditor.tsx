import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { ImagePlus, Plus, Trash2, X } from 'lucide-react'
import type { AddressBook, ContactInput, LabeledValue, PostalAddress } from '@shared/types'
import { Avatar, Button, Field, IconButton } from '@/ui'
import { isValidEmail } from '@/core/format'
import { toast, useAccounts } from '@/core/store'
import { common } from '@/core/i18n'
import { t } from './i18n'
import { imageToSquareJpeg } from './photo'
import { EMAIL_TYPES, PHONE_TYPES, TYPE_LABELS, autoFullName, isEmptyAddress, typeKey, type TypeKey } from './utils'

interface Props {
  /** Brouillon initial (contact existant ou nouveau) */
  initial: ContactInput
  isNew: boolean
  books: AddressBook[]
  initialBookId: string
  saving: boolean
  onSave: (bookId: string, input: ContactInput) => void
  onCancel: () => void
}

function TypeSelect({ value, options, onChange }: { value: string | undefined; options: TypeKey[]; onChange: (v: string) => void }) {
  return (
    <select className="select ct-type" value={typeKey(value)} onChange={(e) => onChange(e.target.value)}>
      {options.map((ty) => (
        <option key={ty} value={ty}>
          {TYPE_LABELS[ty]}
        </option>
      ))}
    </select>
  )
}

function LabeledList({
  title,
  items,
  types,
  placeholder,
  inputType,
  onChange
}: {
  title: string
  items: LabeledValue[]
  types: TypeKey[]
  placeholder: string
  inputType: string
  onChange: (v: LabeledValue[]) => void
}) {
  const set = (i: number, patch: Partial<LabeledValue>): void => onChange(items.map((it, j) => (j === i ? { ...it, ...patch } : it)))
  return (
    <div className="ct-group">
      <div className="ct-group-title">{title}</div>
      {items.map((it, i) => (
        <div className="ct-edit-row" key={i}>
          <TypeSelect value={it.type} options={types} onChange={(type) => set(i, { type })} />
          <input
            className="input grow"
            type={inputType}
            placeholder={placeholder}
            value={it.value}
            onChange={(e) => set(i, { value: e.target.value })}
          />
          <IconButton size="sm" icon={Trash2} label={common.delete} onClick={() => onChange(items.filter((_, j) => j !== i))} />
        </div>
      ))}
      <Button size="sm" variant="ghost" icon={Plus} onClick={() => onChange([...items, { type: types[0] === 'home' ? 'work' : types[0], value: '' }])}>
        {t.add}
      </Button>
    </div>
  )
}

export function ContactEditor({ initial, isNew, books, initialBookId, saving, onSave, onCancel }: Props) {
  const accounts = useAccounts()
  const [d, setD] = useState<ContactInput>(initial)
  const [bookId, setBookId] = useState(initialBookId)
  const [categories, setCategories] = useState(initial.categories.join(', '))
  const [nameTouched, setNameTouched] = useState(
    () => !!initial.fullName && initial.fullName !== autoFullName(initial.firstName ?? '', initial.lastName ?? '')
  )
  const [error, setError] = useState<string>()
  const fileRef = useRef<HTMLInputElement>(null)
  const firstRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    firstRef.current?.focus()
  }, [])

  // Carnets où l'on peut ajouter un contact (le choix n'est proposé qu'à la création)
  const writable = useMemo(() => books.filter((b) => !b.readOnly && b.canAdd !== false), [books])
  const patch = (p: Partial<ContactInput>): void => setD((prev) => ({ ...prev, ...p }))
  const setNames = (p: { firstName?: string; lastName?: string }): void =>
    setD((prev) => {
      const next = { ...prev, ...p }
      if (!nameTouched) next.fullName = autoFullName(next.firstName ?? '', next.lastName ?? '')
      return next
    })

  const pickPhoto = async (file: File | undefined): Promise<void> => {
    if (!file) return
    try {
      patch({ photo: await imageToSquareJpeg(file, 256, 0.85) })
    } catch (e) {
      toast.error(e)
    }
  }

  const submit = (): void => {
    const emails = d.emails.map((e) => ({ ...e, value: e.value.trim() })).filter((e) => e.value)
    const bad = emails.find((e) => !isValidEmail(e.value))
    if (bad) return setError(t.invalidEmail(bad.value))
    const fullName = (d.fullName ?? '').trim() || autoFullName(d.firstName ?? '', d.lastName ?? '')
    if (!fullName && !emails.length) return setError(t.needNameOrEmail)
    if (!bookId) return setError(t.chooseBook)
    setError(undefined)
    const clean = (s: string | undefined): string | undefined => s?.trim() || undefined
    onSave(bookId, {
      ...d,
      fullName: fullName || emails[0].value,
      firstName: clean(d.firstName),
      lastName: clean(d.lastName),
      organization: clean(d.organization),
      title: clean(d.title),
      emails,
      phones: d.phones.map((p) => ({ ...p, value: p.value.trim() })).filter((p) => p.value),
      addresses: d.addresses.filter((a) => !isEmptyAddress(a)),
      urls: d.urls.map((u) => u.trim()).filter(Boolean),
      birthday: clean(d.birthday),
      note: clean(d.note),
      categories: categories.split(',').map((s) => s.trim()).filter(Boolean)
    })
  }

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.preventDefault()
      onCancel()
    } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      submit()
    }
  }

  const setAddr = (i: number, p: Partial<PostalAddress>): void =>
    patch({ addresses: d.addresses.map((a, j) => (j === i ? { ...a, ...p } : a)) })
  const accountName = (id: string): string => accounts.find((a) => a.id === id)?.name ?? t.account
  const displayTitle = d.fullName || t.newContact

  return (
    <div className="ct-detail ct-editor" onKeyDown={onKeyDown}>
      <div className="pane-header drag window-edge">
        <h1 className="grow ct-ellipsis">{isNew ? t.newContact : t.editContact}</h1>
        <Button className="no-drag" size="sm" onClick={onCancel}>
          {common.cancel}
        </Button>
        <Button className="no-drag" size="sm" variant="primary" loading={saving} onClick={submit} title={t.saveTitle}>
          {common.save}
        </Button>
      </div>
      <div className="pane-scroll">
        <div className="ct-card">
          {error && <div className="error-box">{error}</div>}

          <div className="ct-photo-row">
            <Avatar name={displayTitle} src={d.photo} size={84} />
            <div className="ct-photo-actions">
              <Button size="sm" icon={ImagePlus} onClick={() => fileRef.current?.click()}>
                {d.photo ? t.changePhoto : t.addPhoto}
              </Button>
              {d.photo && (
                <Button size="sm" variant="ghost" icon={X} onClick={() => patch({ photo: undefined })}>
                  {t.removePhoto}
                </Button>
              )}
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                hidden
                onChange={(e) => {
                  void pickPhoto(e.target.files?.[0])
                  e.target.value = ''
                }}
              />
            </div>
          </div>

          <div className="ct-grid">
            <Field label={t.firstName}>
              <input ref={firstRef} className="input" value={d.firstName ?? ''} onChange={(e) => setNames({ firstName: e.target.value })} />
            </Field>
            <Field label={t.lastName}>
              <input className="input" value={d.lastName ?? ''} onChange={(e) => setNames({ lastName: e.target.value })} />
            </Field>
            <Field label={t.fullName}>
              <input
                className="input"
                value={d.fullName ?? ''}
                onChange={(e) => {
                  setNameTouched(true)
                  patch({ fullName: e.target.value })
                }}
              />
            </Field>
            <Field label={t.organization}>
              <input className="input" value={d.organization ?? ''} onChange={(e) => patch({ organization: e.target.value })} />
            </Field>
            <Field label={t.jobTitle}>
              <input className="input" value={d.title ?? ''} onChange={(e) => patch({ title: e.target.value })} />
            </Field>
            <Field label={t.secBirthday}>
              <input className="input" type="date" value={d.birthday ?? ''} onChange={(e) => patch({ birthday: e.target.value })} />
            </Field>
          </div>

          <LabeledList title={t.emailsTitle} items={d.emails} types={EMAIL_TYPES} placeholder={t.emailPlaceholder} inputType="email" onChange={(emails) => patch({ emails })} />
          <LabeledList title={t.phonesTitle} items={d.phones} types={PHONE_TYPES} placeholder={t.phonePlaceholder} inputType="tel" onChange={(phones) => patch({ phones })} />

          <div className="ct-group">
            <div className="ct-group-title">{t.addressesTitle}</div>
            {d.addresses.map((a, i) => (
              <div className="ct-addr" key={i}>
                <div className="ct-edit-row">
                  <TypeSelect value={a.type} options={EMAIL_TYPES} onChange={(type) => setAddr(i, { type })} />
                  <input className="input grow" placeholder={t.street} value={a.street ?? ''} onChange={(e) => setAddr(i, { street: e.target.value })} />
                  <IconButton size="sm" icon={Trash2} label={common.delete} onClick={() => patch({ addresses: d.addresses.filter((_, j) => j !== i) })} />
                </div>
                <div className="ct-addr-grid">
                  <input className="input" placeholder={t.postalCode} value={a.postalCode ?? ''} onChange={(e) => setAddr(i, { postalCode: e.target.value })} />
                  <input className="input" placeholder={t.city} value={a.city ?? ''} onChange={(e) => setAddr(i, { city: e.target.value })} />
                  <input className="input" placeholder={t.region} value={a.region ?? ''} onChange={(e) => setAddr(i, { region: e.target.value })} />
                  <input className="input" placeholder={t.country} value={a.country ?? ''} onChange={(e) => setAddr(i, { country: e.target.value })} />
                </div>
              </div>
            ))}
            <Button size="sm" variant="ghost" icon={Plus} onClick={() => patch({ addresses: [...d.addresses, { type: 'home' }] })}>
              {t.add}
            </Button>
          </div>

          <div className="ct-group">
            <div className="ct-group-title">{t.secWebsites}</div>
            {d.urls.map((u, i) => (
              <div className="ct-edit-row" key={i}>
                <input
                  className="input grow"
                  placeholder={t.urlPlaceholder}
                  value={u}
                  onChange={(e) => patch({ urls: d.urls.map((x, j) => (j === i ? e.target.value : x)) })}
                />
                <IconButton size="sm" icon={Trash2} label={common.delete} onClick={() => patch({ urls: d.urls.filter((_, j) => j !== i) })} />
              </div>
            ))}
            <Button size="sm" variant="ghost" icon={Plus} onClick={() => patch({ urls: [...d.urls, ''] })}>
              {t.add}
            </Button>
          </div>

          <Field label={t.categories} hint={t.categoriesHint}>
            <input className="input" value={categories} onChange={(e) => setCategories(e.target.value)} />
          </Field>
          <Field label={t.note}>
            <textarea className="textarea" rows={4} value={d.note ?? ''} onChange={(e) => patch({ note: e.target.value })} />
          </Field>

          {isNew && (
            <Field label={t.addressBook}>
              <select className="select" value={bookId} onChange={(e) => setBookId(e.target.value)}>
                {writable.map((b) => (
                  <option key={b.id} value={b.id}>
                    {accountName(b.accountId)} — {b.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
        </div>
      </div>
    </div>
  )
}
