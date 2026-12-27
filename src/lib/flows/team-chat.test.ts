import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FakeTables } from "./fake-db.test-helper";

const h = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  rpc: vi.fn(async (name: string) =>
    name === "hand_over_lead"
      ? { data: { user: null, waits: false }, error: null }
      : { data: null, error: null },
  ),
  sent: [] as string[],
}));

vi.mock("./admin-client", async () => {
  const { createFakeDb } = await import("./fake-db.test-helper");
  return { supabaseAdmin: () => ({ ...createFakeDb(h.tables as FakeTables), rpc: h.rpc }) };
});

vi.mock("./meta-send", () => ({
  engineSendText: vi.fn(async ({ text }: { text: string }) => {
    h.sent.push(text);
    return { whatsapp_message_id: "wamid.1" };
  }),
  engineSendMedia: vi.fn(),
  engineSendInteractiveButtons: vi.fn(),
  engineSendInteractiveList: vi.fn(),
}));

import { dispatchInboundToFlows } from "./engine";

const say = (text: string) =>
  dispatchInboundToFlows({
    accountId: "acct-1",
    userId: "u-1",
    contactId: "ct-1",
    conversationId: "cv-1",
    message: { kind: "text", text, meta_message_id: `m-${text}` },
    isFirstInboundMessage: false,
  });

const conv = () => h.tables.conversations[0];
const runs = () => h.tables.flow_runs;

function node(node_key: string, node_type: string, config: Record<string, unknown>) {
  return { flow_id: "f", node_key, node_type, config };
}

beforeEach(() => {
  h.sent = [];
  h.rpc.mockClear();
  h.tables = {
    flows: [
      {
        id: "f",
        account_id: "acct-1",
        user_id: "u-1",
        status: "active",
        trigger_type: "keyword",
        trigger_config: { keywords: ["loan"] },
        entry_node_id: "mail",
        fallback_policy: {},
      },
    ],
    flow_nodes: [
      node("mail", "collect_input", {
        prompt_text: "Your email?",
        var_key: "mail",
        validation: "email",
        save_to: "email",
        next_node_key: "city",
      }),
      node("city", "collect_input", {
        prompt_text: "Your city?",
        var_key: "city",
        save_to: "custom:cf-1",
        next_node_key: "team",
      }),
      node("team", "handoff", { note: "From {{vars.city}}", assign_to: "u-2" }),
    ],
    flow_runs: [],
    flow_run_events: [],
    messages: [],
    contacts: [{ id: "ct-1", account_id: "acct-1", email: null }],
    custom_fields: [{ id: "cf-1", account_id: "acct-1" }],
    contact_custom_values: [],
    profiles: [
      { user_id: "u-2", account_id: "acct-1", blocked_at: null, account_role: "agent" },
      { user_id: "u-owner", account_id: "acct-1", blocked_at: null, account_role: "owner" },
    ],
    ai_configs: [],
    notifications: [],
    conversations: [
      {
        id: "cv-1",
        account_id: "acct-1",
        assigned_agent_id: null,
        ai_autoreply_disabled: false,
        ai_paused_at: null,
      },
    ],
  };
});

describe("answers and handover", () => {
  it("asks again for a bad email, saves the answers and passes the chat on", async () => {
    await say("I want a loan");
    await say("ravi at shop");
    expect(h.sent.at(-1)).toContain("email");
    expect(h.tables.contacts[0].email).toBeNull();

    await say("ravi@shop.in");
    await say("Pune");
    expect(h.tables.contacts[0].email).toBe("ravi@shop.in");
    expect(h.tables.contact_custom_values).toEqual([
      { contact_id: "ct-1", custom_field_id: "cf-1", value: "Pune" },
    ]);
    expect(conv()).toMatchObject({
      assigned_agent_id: "u-2",
      ai_autoreply_disabled: true,
      ai_handoff_summary: "From Pune",
      status: "pending",
    });
    expect(runs()[0].status).toBe("handed_off");
  });

  it("does not write to another account's field", async () => {
    h.tables.custom_fields[0].account_id = "acct-2";
    await say("loan");
    await say("ravi@shop.in");
    await say("Pune");
    expect(h.tables.contact_custom_values).toEqual([]);
    expect(runs()[0].status).toBe("handed_off");
  });

  it("tells the owner when the chosen person is gone", async () => {
    h.tables.profiles[0].blocked_at = "2026-01-01";
    await say("loan");
    await say("ravi@shop.in");
    await say("Pune");
    expect(conv().assigned_agent_id).toBeNull();
    expect(h.tables.notifications).toMatchObject([{ user_id: "u-owner", type: "ai_handover" }]);
  });

  it("passes the chat on after too many bad answers", async () => {
    await say("loan");
    for (const text of ["a", "b", "c"]) await say(text);
    expect(conv().ai_autoreply_disabled).toBe(true);
    expect(conv().ai_handoff_summary).toBeTruthy();
    expect(h.tables.notifications).toHaveLength(1);
  });
});

describe("a chat a person handles", () => {
  it("starts no flow when assigned", async () => {
    conv().assigned_agent_id = "u-2";
    expect(await say("loan")).toEqual({ consumed: false, outcome: "no_match" });
    expect(runs()).toEqual([]);
  });

  it("starts no flow soon after a team reply, but does the next day", async () => {
    const reply = {
      conversation_id: "cv-1",
      sender_type: "agent",
      sender_id: "u-2",
      content_type: "text",
      created_at: new Date().toISOString(),
    };
    h.tables.messages = [reply];
    await say("loan");
    expect(runs()).toEqual([]);
    reply.created_at = new Date(Date.now() - 25 * 3_600_000).toISOString();
    await say("loan");
    expect(runs()).toHaveLength(1);
  });

  it("starts again a day after a handover", async () => {
    Object.assign(conv(), { ai_autoreply_disabled: true, ai_paused_at: new Date().toISOString() });
    await say("loan");
    expect(runs()).toEqual([]);
    conv().ai_paused_at = new Date(Date.now() - 25 * 3_600_000).toISOString();
    await say("loan");
    expect(runs()).toHaveLength(1);
    expect(conv().ai_autoreply_disabled).toBe(false);
  });

  it("stops a running flow once someone takes the chat", async () => {
    await say("loan");
    conv().assigned_agent_id = "u-2";
    expect((await say("ravi@shop.in")).consumed).toBe(false);
    expect(runs()[0]).toMatchObject({ status: "paused_by_agent" });
    expect(h.tables.contacts[0].email).toBeNull();
  });
});
