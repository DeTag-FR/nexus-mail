import { useRef } from 'react'
import { BookUser, Library, UserPlus } from 'lucide-react'
import { Button, EmptyState, ErrorBox, Spinner, Resizer } from '@/ui'
import { useHotkey } from '@/core/hooks'
import { t } from './i18n'
import { ContactList } from './ContactList'
import { ContactDetail } from './ContactDetail'
import { ContactEditor } from './ContactEditor'
import { useContacts } from './useContacts'
import './contacts.css'

export default function ContactsModule() {
  const {
    accounts, navigate, books, all, booksQ, contactsQ, bookFilter, setBookFilter, query, setQuery, selectedId, selected,
    editor, setEditor, saving, refreshing, counts, visible, bookOf, accountName, canRemoveFrom, openNew, select, actions,
    save, refresh, active
  } = useContacts()
  const searchRef = useRef<HTMLInputElement>(null)
  useHotkey('mod+f', () => searchRef.current?.focus(), { enabled: active, allowInInputs: true })
  useHotkey('/', () => searchRef.current?.focus(), { enabled: active })

  if (booksQ.loading && !booksQ.data) {
    return (
      <div className="ct-center">
        <Spinner size={22} />
      </div>
    )
  }
  if (booksQ.error) return <div className="ct-center"><ErrorBox error={booksQ.error} /></div>
  if (!books.length) {
    return (
      <div className="ct-center">
        <EmptyState
          icon={BookUser}
          title={t.noBooks}
          action={
            <Button variant="primary" onClick={() => navigate('settings', { section: 'accounts' })}>
              {t.addAccount}
            </Button>
          }
        >
          {t.noBooksHint}
        </EmptyState>
      </div>
    )
  }

  const groups = accounts.map((a) => ({ account: a, books: books.filter((b) => b.accountId === a.id) })).filter((g) => g.books.length)
  const currentBook = bookFilter === 'all' ? undefined : bookOf(bookFilter)

  return (
    <div className="pane-layout ct-layout">
      <aside className="pane-side">
        <div className="pane-header drag">
          <h1>{t.label}</h1>
        </div>
        <div className="pane-scroll">
          <div className="side-section">
            <button className={`side-item ${bookFilter === 'all' ? 'active' : ''}`} onClick={() => setBookFilter('all')}>
              <Library size={15} />
              <span>{t.allContacts}</span>
              <span className="count">{all.length}</span>
            </button>
          </div>
          {groups.map((g) => (
            <div className="side-section" key={g.account.id}>
              <div className="side-title">{g.account.name}</div>
              {g.books.map((b) => (
                <button key={b.id} className={`side-item ${bookFilter === b.id ? 'active' : ''}`} onClick={() => setBookFilter(b.id)}>
                  <BookUser size={15} />
                  <span className="ct-ellipsis">{b.name}</span>
                  <span className="count">{counts.get(b.id) ?? 0}</span>
                </button>
              ))}
            </div>
          ))}
          {books.filter((b) => !accounts.some((a) => a.id === b.accountId)).map((b) => (
            <div className="side-section" key={b.id}>
              <button className={`side-item ${bookFilter === b.id ? 'active' : ''}`} onClick={() => setBookFilter(b.id)}>
                <BookUser size={15} />
                <span className="ct-ellipsis">{b.name}</span>
                <span className="count">{counts.get(b.id) ?? 0}</span>
              </button>
            </div>
          ))}
        </div>
      </aside>
      <Resizer cssVar="--pane-side-w" storageKey="contacts.side" min={170} max={420} />

      <ContactList
        title={currentBook ? currentBook.name : t.allContacts}
        contacts={visible}
        selectedId={selectedId}
        query={query}
        onQuery={setQuery}
        searchRef={searchRef}
        onSelect={select}
        onNew={() => openNew()}
        onRefresh={() => void refresh()}
        refreshing={refreshing}
        loading={contactsQ.loading && !contactsQ.data}
        actions={actions}
      />

      <div className="ct-right">
        {editor ? (
          <ContactEditor
            key={editor.key}
            initial={editor.initial}
            isNew={editor.isNew}
            books={books}
            initialBookId={editor.bookId}
            saving={saving}
            onSave={(b, i) => void save(b, i)}
            onCancel={() => setEditor(null)}
          />
        ) : selected ? (
          <ContactDetail
            key={selected.id}
            contact={selected}
            bookName={`${accountName(selected.accountId)} — ${bookOf(selected.addressBookId)?.name ?? ''}`}
            readOnly={!!bookOf(selected.addressBookId)?.readOnly}
            canDelete={canRemoveFrom(bookOf(selected.addressBookId))}
            actions={actions}
          />
        ) : (
          <>
            <div className="pane-header drag window-edge" />
            <EmptyState icon={UserPlus} title={t.noneSelected} action={<Button onClick={() => openNew()}>{t.cmdNew}</Button>}>
              {t.noneSelectedHint}
            </EmptyState>
          </>
        )}
      </div>
    </div>
  )
}
