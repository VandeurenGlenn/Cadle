import { CONNECTION_NAMES, type ConnectionKind } from '../editor/model/electrical-connection.js'
import { uiText } from '../preferences/language.js'

const english: Record<ConnectionKind, string> = {
  wire: 'Wire', cable: 'Cable', branch: 'Branch', bridge: 'Bridge'
}

export const connectionName = (kind: ConnectionKind) => uiText(english[kind], CONNECTION_NAMES[kind])
