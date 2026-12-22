import { describe, expect, it } from "vitest";

import { buildLoginMessage } from "./login-message";

describe("buildLoginMessage", () => {
  it("renders the exact message the owner sends to a client", () => {
    expect(
      buildLoginMessage({
        loginUrl: "https://crm.example.com/login",
        email: "ana@example.com",
        password: "Tmp-9fK2xQ7m",
      }),
    ).toBe(
      [
        "Your WACRM is ready",
        "Link: https://crm.example.com/login",
        "Email: ana@example.com",
        "Temporary password: Tmp-9fK2xQ7m",
        "Please set a new password after your first login.",
      ].join("\n"),
    );
  });
});
