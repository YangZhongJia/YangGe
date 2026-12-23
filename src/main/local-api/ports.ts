import type { ConversationView, MessageView } from '../../shared/ipc'

export interface LocalApiContact {
  nodeId: string
  name: string
  online: boolean
  company: string
  dept: string
  team: string
}

export interface LocalApiGroupMember {
  nodeId: string
  name: string
}

export interface LocalApiGroup {
  groupId: string
  name: string
  ownerId: string
  members: LocalApiGroupMember[]
}

export interface LocalApiConversation extends ConversationView {
  name: string
}

export interface LocalApiStatus {
  version: string
  nodeId: string
  nick: string
}

export interface LocalApiSendInput {
  to: { type: 'peer' | 'group'; id: string }
  text: string
  mentions: string[]
  replyTo: string | null
}

export interface LocalApiSendImageInput {
  to: { type: 'peer' | 'group'; id: string }
  path: string
}

export interface LocalApiListMessagesInput {
  convId: string | null
  peerId: string | null
  groupId: string | null
  limit: number
  beforeSeq: number | null
}

export interface LocalApiPort {
  status(): LocalApiStatus
  listContacts(input: { query: string; onlineOnly: boolean }): LocalApiContact[]
  listGroups(): LocalApiGroup[]
  listConversations(): LocalApiConversation[]
  listMessages(input: LocalApiListMessagesInput): MessageView[]
  getMessage(id: string): MessageView | null
  sendMessage(input: LocalApiSendInput): MessageView | null
  sendImage(input: LocalApiSendImageInput): Promise<MessageView | null>
}
