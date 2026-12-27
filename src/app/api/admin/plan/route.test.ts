import { beforeEach, expect, it, vi } from "vitest";

import { createFakeAdminDb, type FakeAdminDb } from "../fake-admin-db.test-utils";

const h = vi.hoisted(() => ({ db: null as unknown as FakeAdminDb, role: "owner", ready: true }));
const pay = vi.hoisted(() => ({ createPlan: vi.fn(), createSubscription: vi.fn(), cancelSubscription: vi.fn() }));

vi.mock("@/lib/admin/clients", () => ({
  authorizeAgency: async () => ({ userId: "u", agency: { id: "ag-1", name: "A", role: h.role }, db: h.db.client }),
}));
vi.mock("@/lib/billing/razorpay", () => ({ ...pay, paymentsReady: () => h.ready }));

import { DELETE, POST } from "./route";

const PLAN = "aaaaaaaa-0000-4000-8000-000000000001";
const buy = () => POST(new Request("http://x", { method: "POST", body: JSON.stringify({ planId: PLAN }) }));
const agency = () => h.db.tables.agencies[0];

beforeEach(() => {
  vi.clearAllMocks();
  h.role = "owner";
  h.ready = true;
  h.db = createFakeAdminDb({
    tables: {
      agencies: [{ id: "ag-1", paid_until: null, subscription_id: null, subscription_status: null }],
      agency_plans: [{ id: PLAN, name: "Ten", price: 999, client_limit: 10, is_on: true, razorpay_plan_id: null }],
    },
  });
  pay.createPlan.mockResolvedValue({ id: "plan_1" });
  pay.createSubscription.mockResolvedValue({ id: "sub_1", short_url: "https://rzp.io/x" });
});

it("starts a payment and remembers it", async () => {
  expect(await (await buy()).json()).toEqual({ url: "https://rzp.io/x" });
  expect(agency()).toMatchObject({ subscription_id: "sub_1", subscription_plan_id: PLAN, subscription_status: "created", paid_until: null });
  expect(pay.createSubscription).toHaveBeenCalledWith("plan_1", "ag-1", null);
  expect(h.db.tables.agency_plans[0].razorpay_plan_id).toBe("plan_1");
});

it("never leaves two payments running", async () => {
  Object.assign(agency(), { subscription_id: "old", subscription_status: "active" });
  expect((await buy()).status).toBe(409);
  Object.assign(agency(), { subscription_status: "created" });
  expect((await buy()).status).toBe(200);
  expect(pay.cancelSubscription).toHaveBeenCalledWith("old", false);
});

it("charges only after the time that is paid already", async () => {
  const until = new Date(Date.now() + 10 * 86400_000);
  Object.assign(agency(), { subscription_id: "old", subscription_status: "ending", paid_until: until.toISOString() });
  await buy();
  expect(pay.createSubscription).toHaveBeenCalledWith("plan_1", "ag-1", until);
});

it("stops at the end of the paid month", async () => {
  Object.assign(agency(), { subscription_id: "sub_1", subscription_status: "active" });
  expect((await DELETE()).status).toBe(200);
  expect(pay.cancelSubscription).toHaveBeenCalledWith("sub_1", true);
  expect(agency().subscription_status).toBe("ending");
});

it("is for the owner, and only when payments are set up", async () => {
  h.ready = false;
  expect((await buy()).status).toBe(409);
  h.role = "admin";
  expect((await buy()).status).toBe(403);
  expect(pay.createSubscription).not.toHaveBeenCalled();
});
