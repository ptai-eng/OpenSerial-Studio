export interface TerminalLogEntry {
  text: string;
  isTx?: boolean;
  isMcpTx?: boolean;
  rawBytes?: Uint8Array;
  timestamp?: string;
}

export type TerminalLogItem = string | TerminalLogEntry;
