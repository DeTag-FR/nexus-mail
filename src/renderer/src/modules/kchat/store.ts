import { create } from 'zustand'
import type { KchatChannel, KchatSession, KchatUser } from '@shared/types'

interface KchatState {
  session?: KchatSession
  channels: KchatChannel[]
  users: Record<string, KchatUser>
  activeId?: string
  /** Total de messages non lus (canaux non muets), alimenté par la liste et l'événement kchat:changed */
  badge: number
  setSession: (s?: KchatSession) => void
  setChannels: (c: KchatChannel[]) => void
  addUsers: (u: KchatUser[]) => void
  setActive: (id?: string) => void
  setBadge: (n: number) => void
}

export const useKchat = create<KchatState>((set, get) => ({
  channels: [],
  users: {},
  badge: 0,
  setSession: (session) => set({ session }),
  setChannels: (channels) => set({ channels, badge: channels.filter((c) => !c.muted).reduce((n, c) => n + c.unread, 0) }),
  addUsers: (list) => {
    if (!list.length) return
    const users = { ...get().users }
    for (const u of list) users[u.id] = u
    set({ users })
  },
  setActive: (activeId) => set({ activeId }),
  setBadge: (badge) => set({ badge })
}))
