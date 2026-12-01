/** Inbound text that means "stop messaging me". English, Hindi and common Hinglish. */
const STOP_PATTERNS: RegExp[] = [
  /^\s*(stop|stop all|stop promo|unsubscribe|unsub|cancel|end|quit|opt ?out|remove me|no more)\s*[.!]*\s*$/i,
  /^\s*(band karo|band kar do|mat bhejo|nahi chahiye)\s*[.!]*\s*$/i,
  /^\s*(रोकें|रोको|बंद करो|बंद करें|मत भेजो)\s*[।.!]*\s*$/u,
];

const START_PATTERNS: RegExp[] = [/^\s*(start|subscribe|unstop|resume)\s*[.!]*\s*$/i, /^\s*(शुरू करें|शुरू)\s*$/u];

export type InboundIntent = "opt_out" | "opt_in" | "other";

export function classifyInbound(text: string): InboundIntent {
  if (STOP_PATTERNS.some((r) => r.test(text))) return "opt_out";
  if (START_PATTERNS.some((r) => r.test(text))) return "opt_in";
  return "other";
}
