import { describe, expect, it } from "vitest";
import { customerSays, newTest, type SimFlow, type SimState } from "./simulate";
import { starterNodes } from "./starter";
import { getFlowTemplate, listFlowTemplates } from "./templates";
import { validateFlowForActivation } from "./validate";

const flowOf = (slug: string): SimFlow => ({ ...getFlowTemplate(slug)!, fallback_policy: {} }) as SimFlow;
const last = (s: SimState) => s.log.at(-1)!;

describe("test chat", () => {
  it("does not start on a word inside another word", () => {
    const s = customerSays(flowOf("welcome_menu"), newTest(), "nahi chahiye");
    expect(last(s)).toEqual({ kind: "info", code: "notStarted" });
    const started = customerSays(flowOf("welcome_menu"), s, "hi");
    expect(last(started)).toMatchObject({ kind: "bot" });
  });

  it("walks the lead flow: asks a bad email again, saves the answers, fills the note", () => {
    const flow = flowOf("lead_capture");
    let s = customerSays(flow, newTest(), "hello");
    s = customerSays(flow, s, "Ravi");
    expect(last(s)).toMatchObject({ kind: "bot", text: expect.stringContaining("Ravi") });
    s = customerSays(flow, s, "not an email");
    expect(s.ended).toBe(false);
    s = customerSays(flow, s, "ravi@shop.in");
    s = customerSays(flow, s, "Shop");
    expect(s.contact).toEqual({ name: "Ravi", email: "ravi@shop.in", company: "Shop" });
    expect(last(s)).toMatchObject({ code: "handoff", detail: expect.stringContaining("ravi@shop.in") });
    expect(s.ended).toBe(true);
  });

  it("takes a tap or the typed option, and gives up after three misses", () => {
    const flow = flowOf("welcome_menu");
    const menu = customerSays(flow, newTest(), "hi");
    expect(last(customerSays(flow, menu, "x", "new"))).toMatchObject({ code: "handoff" });
    expect(last(customerSays(flow, menu, "new customer"))).toMatchObject({ code: "handoff" });
    let s = menu;
    for (const text of ["a", "b"]) s = customerSays(flow, s, text);
    expect(last(s)).toMatchObject({ kind: "bot" });
    expect(last(customerSays(flow, s, "c"))).toMatchObject({ code: "notUnderstood" });
  });
});

describe("ready-made flows", () => {
  it("cannot be switched on while an answer is missing", () => {
    const blocked = listFlowTemplates().filter((f) =>
      validateFlowForActivation(f as never, f.nodes as never).some((i) => i.severity === "error"),
    );
    expect(blocked.map((f) => f.slug)).toEqual(["faq_bot"]);
  });
});

describe("a new flow from the form", () => {
  it("can be switched on right away and ends where it was told", () => {
    for (const [buttons, then, code] of [
      [[], "end", "end"],
      [["Prices", " ", "Timing"], "team", "handoff"],
      [["Call me"], "u-1", "handoff"],
    ] as const) {
      const flow: SimFlow & { name: string } = {
        name: "New",
        trigger_type: "keyword",
        trigger_config: { keywords: ["hi"] },
        entry_node_id: "start",
        fallback_policy: {},
        nodes: starterNodes({ text: "Hello", buttons: [...buttons], then }),
      };
      expect(validateFlowForActivation(flow as never, flow.nodes)).toEqual([]);
      let s = customerSays(flow, newTest(), "hi");
      if (buttons.length > 0) s = customerSays(flow, s, buttons[0]!);
      expect(last(s)).toMatchObject({ code });
    }
  });
});
