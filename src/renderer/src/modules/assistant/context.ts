import { format } from 'date-fns'
import type { AiChatContext, KchatPost, KchatUser, MessageSummary } from '@shared/types'
import { invoke } from '@/core/ipc'
import { locale } from '@/core/format'
import { toast, useApp } from '@/core/store'
import { isMessageWindow, navigateMain } from '@/core/window'
import { htmlToText } from '@/modules/mail/ai'
import { SUMMARY_QUESTION, useAssistant } from './store'
import { t } from './i18n'

/**
 * Discussions jointes à l'assistant : une conversation mail ou les derniers messages d'un canal kChat,
 * mises en texte (du plus ancien au plus récent) puis résumées dans le module Assistant.
 */

const MAX_MAIL_MESSAGES = 15

/** En-têtes de citation et de transfert (fr, de, it, en) */
const QUOTE_HEADER =
  /^\s*(Le .{3,200} a écrit\s*:|On .{3,200} wrote\s*:|Am .{3,200} schrieb .{0,200}:|Il .{3,200} ha scritto\s*:|-{3,}\s*(Message d’origine|Original Message|Message transféré|Ursprüngliche Nachricht|Weitergeleitete Nachricht|Messaggio originale|Messaggio inoltrato|Forwarded message))/i

/** Corps d'un mail sans la citation des messages précédents (déjà présents dans la conversation) */
function withoutQuote(text: string): string {
  const lines = text.split('\n')
  const out: string[] = []
  for (const line of lines) {
    if (QUOTE_HEADER.test(line)) break
    if (/^\s*>/.test(line)) continue
    out.push(line)
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

function when(ms: number): string {
  return format(new Date(ms), t.dateFormat, { locale })
}

/** Conversation mail → texte (les plus récents si elle est très longue) */
export async function mailThreadContext(messages: MessageSummary[]): Promise<AiChatContext> {
  const list = messages.slice(-MAX_MAIL_MESSAGES)
  const details = await Promise.all(list.map((m) => invoke('mail:getMessage', m.accountId, m.folder, m.uid)))
  const parts = details.map((d, i) => {
    const from = d.from[0] ? (d.from[0].name ? `${d.from[0].name} <${d.from[0].address}>` : d.from[0].address) : t.unknownSender
    const to = d.to.map((a) => a.name || a.address).join(', ')
    const body = withoutQuote(d.text?.trim() || (d.html ? htmlToText(d.html) : ''))
    const files = d.attachments.length ? `\n[${t.attachments} : ${d.attachments.map((a) => a.filename).join(', ')}]` : ''
    return `--- Message ${i + 1}/${details.length} — ${when(new Date(d.date).getTime())} ---\n${t.from} : ${from}\n${t.to} : ${to}\n\n${body}${files}`
  })
  const skipped = messages.length - list.length
  const head = skipped > 0 ? `${t.skipped(skipped)}\n\n` : ''
  return {
    kind: 'mail',
    title: details[details.length - 1]?.subject || t.noSubject,
    text: head + parts.join('\n\n'),
    count: details.length
  }
}

/** Canal kChat → texte des derniers messages (deux pages au plus) */
export async function kchatChannelContext(channelId: string, title: string): Promise<AiChatContext> {
  const first = await invoke('kchat:posts', channelId)
  let posts: KchatPost[] = first.posts
  const users = new Map<string, KchatUser>(first.users.map((u) => [u.id, u]))
  if (first.hasMore && posts.length) {
    const older = await invoke('kchat:posts', channelId, posts[0].id).catch(() => undefined)
    if (older) {
      posts = [...older.posts, ...posts]
      for (const u of older.users) users.set(u.id, u)
    }
  }
  const lines = posts
    .filter((p) => !p.system)
    .sort((a, b) => a.createAt - b.createAt)
    .map((p) => {
      const u = users.get(p.userId)
      const who = u ? u.displayName || u.username : t.someone
      const thread = p.rootId ? ` (${t.inThread})` : ''
      const files = p.files.length ? ` [${t.files} : ${p.files.map((f) => f.name).join(', ')}]` : ''
      return `[${when(p.createAt)}] ${who}${thread} : ${p.message.trim()}${files}`
    })
  return { kind: 'kchat', title, text: lines.join('\n'), count: lines.length }
}

/** Ouvre l'assistant sur la discussion et demande son résumé */
export async function summarizeInAssistant(build: () => Promise<AiChatContext>): Promise<void> {
  try {
    const ctx = await build()
    if (!ctx.text.trim()) throw new Error(t.nothingToSummarize)
    // Fenêtre message : l'assistant n'existe que dans la fenêtre principale, qui reçoit la discussion (AssistantModule, `nav.params`)
    if (isMessageWindow) {
      await navigateMain('assistant', { action: 'summarize', kind: ctx.kind, title: ctx.title, text: ctx.text, count: ctx.count })
      return
    }
    useApp.getState().navigate('assistant')
    await useAssistant.getState().startWithContext(ctx, SUMMARY_QUESTION)
  } catch (e) {
    toast.error(e)
  }
}
