// Pure derivation of a client's status, setup checklist and last error
// for the Admin page. Callers gather the raw inputs; this decides.

export type ClientStatus = "active" | "password_pending" | "blocked";

export interface ClientHealthInput {
  disabledAt: string | null;
  mustChangePassword: boolean;
  whatsappStatus: string | null;
  metaAppId: string | null;
  aiActive: boolean;
  aiAutoReply: boolean;
  aiRepliesThisMonth: number;
  capiEnabled: boolean;
  lastCapiFailure: string | null;
  lastRegistrationError: string | null;
  lastInboundAt: string | null;
}

export interface ClientSummary {
  status: ClientStatus;
  checklist: {
    passwordChanged: boolean;
    whatsapp: boolean;
    ai: boolean;
    metaEvents: boolean;
  };
  lastError: string | null;
}

export function summarizeClient(input: ClientHealthInput): ClientSummary {
  const status: ClientStatus = input.disabledAt
    ? "blocked"
    : input.mustChangePassword
      ? "password_pending"
      : "active";

  return {
    status,
    checklist: {
      passwordChanged: !input.mustChangePassword,
      whatsapp: input.whatsappStatus === "connected",
      ai: input.aiActive,
      metaEvents: input.capiEnabled,
    },
    lastError: input.lastRegistrationError || input.lastCapiFailure || null,
  };
}
