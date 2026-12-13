export type CommandGroup = 'Navigation' | 'Connection' | 'Actions' | 'Appearance';

export const COMMAND_GROUP_ORDER: readonly CommandGroup[] = [
  'Navigation',
  'Connection',
  'Actions',
  'Appearance',
] as const;

export const MAX_RECENT_COMMANDS = 5;
export const RECENT_COMMANDS_STORAGE_KEY = 'openserial_studio_recent_cmds_v1';

export interface CommandDefinition {
  id: string;
  label: string;
  group: CommandGroup;
  keywords?: readonly string[];
  shortcut?: string;
  hint?: string;
  when?: () => boolean;
  run: () => void | Promise<void>;
}

const WORD_BOUNDARY_RE = /[\s\-_/:.+()[\]]/;

function isWordBoundary(text: string, idx: number): boolean {
  if (idx <= 0) return true;
  return WORD_BOUNDARY_RE.test(text[idx - 1]);
}

/**
 * Scores a single query token against a candidate string.
 * Strict ranking tiers:
 *   exact (1000) > prefix (700..850) > word-boundary (520..650) > contiguous substring (360..480) > subsequence (100..320) > no match (0)
 */
export function scoreTokenAgainstField(token: string, candidate: string): number {
  const q = token.trim().toLowerCase();
  const c = candidate.trim().toLowerCase();
  if (!q || !c) return 0;

  if (c === q) return 1000;

  if (c.startsWith(q)) {
    const lengthPenalty = Math.min(120, c.length - q.length);
    return 850 - lengthPenalty;
  }

  // Word-boundary prefix match
  let searchPos = 0;
  while (searchPos < c.length) {
    const found = c.indexOf(q, searchPos);
    if (found === -1) break;
    if (isWordBoundary(c, found)) {
      const posPenalty = Math.min(100, found * 2);
      return 650 - posPenalty;
    }
    searchPos = found + 1;
  }

  // Contiguous substring match
  const subIdx = c.indexOf(q);
  if (subIdx !== -1) {
    const posPenalty = Math.min(100, subIdx * 2);
    return 480 - posPenalty;
  }

  // Subsequence match (every character of q appears in order in c)
  let qi = 0;
  let consecutive = 0;
  let maxConsecutive = 0;
  let boundaryHits = 0;
  let firstMatch = -1;
  let lastMatch = -1;

  for (let ci = 0; ci < c.length && qi < q.length; ci += 1) {
    if (c[ci] === q[qi]) {
      if (firstMatch === -1) firstMatch = ci;
      if (lastMatch === ci - 1) {
        consecutive += 1;
      } else {
        consecutive = 1;
      }
      if (consecutive > maxConsecutive) maxConsecutive = consecutive;
      if (isWordBoundary(c, ci)) boundaryHits += 1;
      lastMatch = ci;
      qi += 1;
    }
  }

  if (qi < q.length) return 0;

  const span = Math.max(q.length, lastMatch - firstMatch + 1);
  const tightness = Math.round((q.length / span) * 100);
  const bonus = Math.min(80, maxConsecutive * 16 + boundaryHits * 18);
  return Math.min(320, 110 + tightness + bonus);
}

function scoreSingleQueryOnCommand(
  token: string,
  cmd: Pick<CommandDefinition, 'label' | 'group' | 'keywords'>,
): number {
  let best = scoreTokenAgainstField(token, cmd.label);

  if (cmd.keywords) {
    for (const kw of cmd.keywords) {
      const kwScore = Math.round(scoreTokenAgainstField(token, kw) * 0.88);
      if (kwScore > best) best = kwScore;
    }
  }

  const groupScore = Math.round(scoreTokenAgainstField(token, cmd.group) * 0.65);
  if (groupScore > best) best = groupScore;

  return best;
}

/**
 * Scores a full user query against a command definition.
 * Supports both single-token queries (preserving exact > prefix > word-boundary > subsequence)
 * and multi-token queries (every whitespace-delimited token must match).
 */
export function scoreCommandMatch(
  query: string,
  cmd: Pick<CommandDefinition, 'label' | 'group' | 'keywords'>,
): number {
  const trimmed = query.trim();
  if (!trimmed) return 0;

  const direct = scoreSingleQueryOnCommand(trimmed, cmd);
  const tokens = trimmed.split(/\s+/).filter(Boolean);
  if (tokens.length <= 1) {
    return direct;
  }

  let total = 0;
  for (const token of tokens) {
    const s = scoreSingleQueryOnCommand(token, cmd);
    if (s <= 0) return direct;
    total += s;
  }
  const multiScore = Math.round((total / tokens.length) * 0.92);
  return Math.max(direct, multiScore);
}

export function isCommandAvailable(cmd: Pick<CommandDefinition, 'when'>): boolean {
  if (!cmd.when) return true;
  try {
    return Boolean(cmd.when());
  } catch {
    return false;
  }
}

export interface CommandSection {
  title: string;
  items: CommandDefinition[];
}

/**
 * Partitions available commands for the empty-query view:
 * Recent commands appear first (without duplicates), followed by groups in canonical order.
 */
export function partitionEmptyQueryCommands(
  commands: readonly CommandDefinition[],
  recentIds: readonly string[] = [],
): CommandSection[] {
  const available = commands.filter(isCommandAvailable);
  const byId = new Map<string, CommandDefinition>();
  for (const cmd of available) {
    byId.set(cmd.id, cmd);
  }

  const recentSet = new Set<string>();
  const recentItems: CommandDefinition[] = [];
  for (const id of recentIds) {
    if (recentItems.length >= MAX_RECENT_COMMANDS) break;
    const found = byId.get(id);
    if (found && !recentSet.has(id)) {
      recentSet.add(id);
      recentItems.push(found);
    }
  }

  const sections: CommandSection[] = [];
  if (recentItems.length > 0) {
    sections.push({ title: 'Recent', items: recentItems });
  }

  for (const group of COMMAND_GROUP_ORDER) {
    const items = available.filter((cmd) => cmd.group === group && !recentSet.has(cmd.id));
    if (items.length > 0) {
      sections.push({ title: group, items });
    }
  }

  return sections;
}

export function filterAndRankCommands(
  commands: readonly CommandDefinition[],
  query: string,
  recentIds: readonly string[] = [],
): CommandDefinition[] {
  const trimmed = query.trim();
  if (!trimmed) {
    return partitionEmptyQueryCommands(commands, recentIds).flatMap((s) => s.items);
  }

  const recentRank = new Map<string, number>();
  recentIds.forEach((id, idx) => {
    if (!recentRank.has(id)) recentRank.set(id, idx);
  });

  const scored: Array<{ cmd: CommandDefinition; score: number; index: number }> = [];
  commands.forEach((cmd, index) => {
    if (!isCommandAvailable(cmd)) return;
    const score = scoreCommandMatch(trimmed, cmd);
    if (score > 0) {
      scored.push({ cmd, score, index });
    }
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const ra = recentRank.get(a.cmd.id) ?? Number.MAX_SAFE_INTEGER;
    const rb = recentRank.get(b.cmd.id) ?? Number.MAX_SAFE_INTEGER;
    if (ra !== rb) return ra - rb;
    return a.index - b.index;
  });

  return scored.map((entry) => entry.cmd);
}

/**
 * Prepends a command id to recent history, deduplicating and capping at MAX_RECENT_COMMANDS (5).
 */
export function pushRecentCommandId(
  recentIds: readonly string[],
  commandId: string,
  maxRecent = MAX_RECENT_COMMANDS,
): string[] {
  const trimmed = commandId.trim();
  if (!trimmed) return [...recentIds].slice(0, maxRecent);
  const next = [trimmed, ...recentIds.filter((id) => id !== trimmed)];
  return next.slice(0, maxRecent);
}

export function parseStoredRecentIds(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const result: string[] = [];
    for (const item of parsed) {
      if (typeof item === 'string' && item.trim() && !seen.has(item)) {
        seen.add(item);
        result.push(item);
        if (result.length >= MAX_RECENT_COMMANDS) break;
      }
    }
    return result;
  } catch {
    return [];
  }
}
