import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  event: {} as unknown,
  order: null as Record<string, unknown> | null,
  rpc: vi.fn(),
}));

vi.mock("@polar-sh/sdk/webhooks", () => ({
  validateEvent: () => h.event,
  WebhookVerificationError: class extends Error {},
}));
vi.mock("@/lib/supabase/server", () => ({
  createAdminSupabaseClient: () => ({
    rpc: h.rpc,
    from: () => {
      const q: Record<string, unknown> = {
        insert: async () => ({ error: null }),
        single: async () => ({ data: h.order, error: h.order ? null : { message: "none" } }),
        maybeSingle: async () => ({ data: h.order, error: null }),
        then: (r: (v: unknown) => unknown) => r({ error: null }),
      };
      for (const m of ["select", "eq", "update"]) q[m] = () => q;
      return q;
    },
  }),
}));

import { POST } from "@/app/api/webhook/polar/route";

const send = (type: string) => {
  h.event = { type, data: { id: "po", metadata: { order_id: "o1", user_id: "u1" } } };
  return POST(new Request("http://x", { method: "POST", body: "{}" }));
};
const order = { id: "1", package_id: "p", points: 1000, bonus_points: 100, first_purchase_bonus: 50 };

beforeEach(() => {
  process.env.POLAR_WEBHOOK_SECRET = "s";
  h.rpc.mockReset().mockResolvedValue({ data: { success: true }, error: null });
});

describe("Polar 웹훅", () => {
  it("확정됐지만 포인트가 미지급인 주문은 재전송 때 충전한다", async () => {
    h.order = { ...order, status: "confirmed", points_charged_at: null };
    await send("order.paid");
    expect(h.rpc).toHaveBeenCalledWith("charge_payment_points", expect.objectContaining({ p_total_points: 1150 }));
  });
  it("지급까지 끝난 주문과 취소된 주문은 다시 충전하지 않는다", async () => {
    h.order = { ...order, status: "confirmed", points_charged_at: "2026-01-01" };
    await send("order.paid");
    h.order = { ...order, status: "cancelled", points_charged_at: null };
    await send("order.paid");
    expect(h.rpc).not.toHaveBeenCalled();
  });
  it("충전 함수가 success:false 를 주면 재전송되도록 500", async () => {
    h.order = { ...order, status: "pending", points_charged_at: null };
    h.rpc.mockResolvedValue({ data: { success: false, error: "x" }, error: null });
    expect((await send("order.paid")).status).toBe(500);
  });
  it("환불 시 지급 합계를 넘기고 실패하면 500", async () => {
    h.order = { ...order, status: "confirmed", points_charged_at: "2026-01-01" };
    expect((await send("order.refunded")).status).toBe(202);
    expect(h.rpc).toHaveBeenCalledWith("refund_payment_points", expect.objectContaining({ p_total_points: 1150 }));
    h.rpc.mockResolvedValue({ data: null, error: { message: "x" } });
    expect((await send("order.refunded")).status).toBe(500);
  });
});
