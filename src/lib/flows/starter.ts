import type { SendButtonsNodeConfig } from "./types";

/**
 * The steps of a new flow from the three questions of its form: what to
 * say, which buttons, and who gets the chat (`"team"`, a member's id, or
 * `"end"` for nobody).
 */
export function starterNodes({ text, buttons, then }: { text: string; buttons: string[]; then: string }) {
  const titles = buttons.map((b) => b.trim()).filter(Boolean);
  return [
    { node_key: "start", node_type: "start", config: { next_node_key: "message" } },
    titles.length > 0
      ? {
          node_key: "message",
          node_type: "send_buttons",
          config: {
            text: text.trim(),
            buttons: titles.map((title, i) => ({
              reply_id: `btn_${i + 1}`,
              title,
              next_node_key: "last",
            })),
          } satisfies SendButtonsNodeConfig,
        }
      : {
          node_key: "message",
          node_type: "send_message",
          config: { text: text.trim(), next_node_key: "last" },
        },
    then === "end"
      ? { node_key: "last", node_type: "end", config: {} }
      : {
          node_key: "last",
          node_type: "handoff",
          config: { note: "", ...(then === "team" ? {} : { assign_to: then }) },
        },
  ];
}
