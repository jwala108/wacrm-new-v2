/**
 * The test chat of the editor: runs the flow on screen, saved or not,
 * without WhatsApp, the database or a customer. Every decision comes
 * from the functions the engine uses.
 */

import { decideFallback, resolveFallbackPolicy } from "./fallback";
import {
  evaluateConditionPredicate,
  interpolateVars,
  isValidAnswer,
  matchReplyId,
  matchTypedOption,
  matchesKeywordTrigger,
  retryText,
} from "./logic";
import {
  MAX_NODES_PER_ADVANCE,
  type CollectInputNodeConfig,
  type ConditionNodeConfig,
  type KeywordTriggerConfig,
  type SendButtonsNodeConfig,
  type SendListNodeConfig,
} from "./types";

export interface SimFlow {
  trigger_type: string;
  trigger_config: Record<string, unknown>;
  entry_node_id: string | null;
  fallback_policy: unknown;
  nodes: { node_key: string; node_type: string; config: Record<string, unknown> }[];
}

export type SimEntry =
  | { kind: "customer"; text: string }
  | {
      kind: "bot";
      text: string;
      header?: string;
      footer?: string;
      media?: string;
      options?: { id: string; title: string; description?: string }[];
    }
  /** What the customer does not see. `code` is a key under Flows.test. */
  | { kind: "info"; code: SimInfo; detail?: string };

type SimInfo =
  | "notStarted"
  | "saved"
  | "tagAdded"
  | "tagRemoved"
  | "handoff"
  | "notUnderstood"
  | "end"
  | "ignored"
  | "broken";

export interface SimState {
  log: SimEntry[];
  /** The step that waits for the customer; null before the start. */
  waitingAt: string | null;
  ended: boolean;
  vars: Record<string, string>;
  contact: Record<string, string>;
  tags: string[];
  reprompts: number;
}

export const newTest = (): SimState => ({
  log: [],
  waitingAt: null,
  ended: false,
  vars: {},
  contact: {},
  tags: [],
  reprompts: 0,
});

/** The customer writes, or taps an option (then `replyId` is set). */
export function customerSays(
  flow: SimFlow,
  before: SimState,
  text: string,
  replyId?: string,
): SimState {
  const s: SimState = structuredClone(before);
  if (s.ended) return s;
  const first = !s.log.some((e) => e.kind === "customer");
  s.log.push({ kind: "customer", text });

  if (!s.waitingAt) {
    const starts =
      flow.trigger_type === "keyword"
        ? matchesKeywordTrigger(text, flow.trigger_config as unknown as KeywordTriggerConfig)
        : flow.trigger_type === "first_inbound_message" && first;
    if (starts) walk(flow, s, flow.entry_node_id);
    else s.log.push({ kind: "info", code: "notStarted" });
    return s;
  }

  const node = flow.nodes.find((n) => n.node_key === s.waitingAt);
  if (!node) return stop(s, "broken");

  if (node.node_type === "collect_input" && !replyId) {
    const cfg = node.config as unknown as CollectInputNodeConfig;
    const answer = text.trim();
    if (answer && isValidAnswer(cfg.validation, answer)) {
      s.vars[cfg.var_key] = answer;
      if (cfg.save_to) {
        s.contact[cfg.save_to] = answer;
        s.log.push({ kind: "info", code: "saved", detail: answer });
      }
      walk(flow, s, cfg.next_node_key);
      return s;
    }
  } else {
    const next = replyId ? matchReplyId(node, replyId) : matchTypedOption(node, text);
    if (next) {
      walk(flow, s, next);
      return s;
    }
  }

  s.reprompts += 1;
  const action = decideFallback({
    policy: resolveFallbackPolicy(flow.fallback_policy),
    reprompt_count: s.reprompts,
  });
  if (action.type === "reprompt") {
    s.log.push(
      node.node_type === "collect_input"
        ? { kind: "bot", text: say(s, retryText(node.config as unknown as CollectInputNodeConfig)) }
        : prompt(s, node),
    );
    return s;
  }
  if (action.type === "ignore") {
    s.log.push({ kind: "info", code: "ignored" });
    return s;
  }
  return stop(s, action.type === "handoff" ? "notUnderstood" : "end");
}

const say = (s: SimState, text: unknown) => interpolateVars(String(text ?? ""), s.vars);

function stop(s: SimState, code: SimInfo, detail?: string): SimState {
  s.log.push({ kind: "info", code, detail });
  s.ended = true;
  return s;
}

/** A step as the customer sees it. */
export function prompt(s: SimState, node: SimFlow["nodes"][number]): Extract<SimEntry, { kind: "bot" }> {
  const cfg = node.config as Record<string, unknown>;
  const rows =
    node.node_type === "send_buttons"
      ? (cfg as unknown as SendButtonsNodeConfig).buttons
      : node.node_type === "send_list"
        ? (cfg as unknown as SendListNodeConfig).sections?.flatMap((x) => x.rows)
        : undefined;
  return {
    kind: "bot",
    text: say(s, cfg.text ?? cfg.prompt_text ?? cfg.caption),
    header: say(s, cfg.header_text) || undefined,
    footer: say(s, cfg.footer_text) || undefined,
    media:
      node.node_type === "send_media"
        ? String(cfg.filename || cfg.media_type || "")
        : undefined,
    options: rows?.map((r) => ({
      id: r.reply_id,
      title: say(s, r.title),
      description: "description" in r ? say(s, r.description) || undefined : undefined,
    })),
  };
}

function walk(flow: SimFlow, s: SimState, from: string | null): void {
  s.reprompts = 0;
  let key = from;
  for (let i = 0; i < MAX_NODES_PER_ADVANCE; i += 1) {
    const node = flow.nodes.find((n) => n.node_key === key);
    if (!node) return void stop(s, "broken");
    const cfg = node.config as Record<string, string>;
    switch (node.node_type) {
      case "send_message":
      case "send_media":
        s.log.push(prompt(s, node));
        break;
      case "send_buttons":
      case "send_list":
      case "collect_input":
        s.log.push(prompt(s, node));
        s.waitingAt = node.node_key;
        return;
      case "set_tag": {
        const add = cfg.mode !== "remove";
        s.tags = s.tags.filter((t) => t !== cfg.tag_id);
        if (add) s.tags.push(cfg.tag_id);
        s.log.push({ kind: "info", code: add ? "tagAdded" : "tagRemoved", detail: cfg.tag_id });
        break;
      }
      case "condition": {
        const c = node.config as unknown as ConditionNodeConfig;
        const value =
          c.subject === "tag"
            ? s.tags.find((t) => t === c.subject_key)
            : (c.subject === "var" ? s.vars : s.contact)[c.subject_key];
        key = evaluateConditionPredicate({
          operator: c.operator,
          subjectValue: value,
          configValue: c.value,
        })
          ? c.true_next
          : c.false_next;
        continue;
      }
      case "handoff":
        return void stop(s, "handoff", say(s, cfg.note));
      case "end":
        return void stop(s, "end");
    }
    key = cfg.next_node_key;
  }
  stop(s, "broken");
}
