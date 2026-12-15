/**
 * GET/PATCH/DELETE /api/leads/[id]: role-based access, update validation,
 * assignment rules and activity logging. Prisma and the session are mocked.
 */
import { NextRequest } from "next/server";
import { GET, PATCH, DELETE } from "@/app/api/leads/[id]/route";
import { getServerSession } from "next-auth/next";
import { prisma } from "@/lib/prisma";

jest.mock("next-auth/next", () => ({ getServerSession: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  prisma: {
    lead: {
      findUnique: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    user: { findUnique: jest.fn() },
    activityLog: { create: jest.fn() },
  },
}));

const leadFindUnique = prisma.lead.findUnique as jest.Mock;
const leadUpdate = prisma.lead.update as jest.Mock;
const leadDelete = prisma.lead.delete as jest.Mock;
const userFindUnique = prisma.user.findUnique as jest.Mock;
const activityCreate = prisma.activityLog.create as jest.Mock;
const session = getServerSession as jest.Mock;

const ADMIN = { user: { id: "admin-id", role: "ADMIN" } };
const MEMBER = { user: { id: "member-id", role: "MEMBER" } };
const OTHER_MEMBER = { user: { id: "other-id", role: "MEMBER" } };

const OWNED_LEAD = {
  id: "lead-1",
  name: "Ada",
  email: "ada@example.com",
  status: "NEW",
  value: 1000,
  assignedToId: "member-id",
};

const ctx = (id = "lead-1") => ({ params: Promise.resolve({ id }) });
const patchReq = (body: Record<string, unknown>) =>
  new NextRequest("http://localhost/api/leads/lead-1", {
    method: "PATCH",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });

beforeEach(() => {
  jest.clearAllMocks();
  leadFindUnique.mockResolvedValue({ ...OWNED_LEAD });
  leadUpdate.mockImplementation(({ data }) =>
    Promise.resolve({ ...OWNED_LEAD, ...data })
  );
  leadDelete.mockResolvedValue({ ...OWNED_LEAD });
  activityCreate.mockResolvedValue({});
});

describe("GET /api/leads/[id]", () => {
  const getReq = () => new NextRequest("http://localhost/api/leads/lead-1");

  it("returns 401 when unauthenticated", async () => {
    session.mockResolvedValue(null);
    expect((await GET(getReq(), ctx())).status).toBe(401);
    expect(leadFindUnique).not.toHaveBeenCalled();
  });

  it("returns 404 for a missing lead", async () => {
    session.mockResolvedValue(ADMIN);
    leadFindUnique.mockResolvedValue(null);
    expect((await GET(getReq(), ctx("missing"))).status).toBe(404);
  });

  it("forbids a MEMBER from viewing another member's lead", async () => {
    session.mockResolvedValue(OTHER_MEMBER);
    expect((await GET(getReq(), ctx())).status).toBe(403);
  });

  it("forbids a MEMBER from viewing an unassigned lead", async () => {
    session.mockResolvedValue(MEMBER);
    leadFindUnique.mockResolvedValue({ ...OWNED_LEAD, assignedToId: null });
    expect((await GET(getReq(), ctx())).status).toBe(403);
  });

  it("returns the lead to its assigned MEMBER", async () => {
    session.mockResolvedValue(MEMBER);
    const res = await GET(getReq(), ctx());
    expect(res.status).toBe(200);
    expect((await res.json()).id).toBe("lead-1");
  });

  it("returns any lead to an ADMIN, with notes and activities", async () => {
    session.mockResolvedValue(ADMIN);
    const res = await GET(getReq(), ctx());
    expect(res.status).toBe(200);
    const include = leadFindUnique.mock.calls[0][0].include;
    expect(include.assignedTo).toBeDefined();
    expect(include.notes.orderBy).toEqual({ createdAt: "desc" });
    expect(include.activities.orderBy).toEqual({ createdAt: "desc" });
  });
});

describe("PATCH /api/leads/[id]", () => {
  it("returns 401 when unauthenticated", async () => {
    session.mockResolvedValue(null);
    expect((await PATCH(patchReq({ status: "WON" }), ctx())).status).toBe(401);
    expect(leadUpdate).not.toHaveBeenCalled();
  });

  it("returns 404 for a missing lead", async () => {
    session.mockResolvedValue(ADMIN);
    leadFindUnique.mockResolvedValue(null);
    expect((await PATCH(patchReq({ status: "WON" }), ctx())).status).toBe(404);
  });

  it("forbids a MEMBER from editing another member's lead", async () => {
    session.mockResolvedValue(OTHER_MEMBER);
    expect((await PATCH(patchReq({ status: "WON" }), ctx())).status).toBe(403);
    expect(leadUpdate).not.toHaveBeenCalled();
  });

  it.each(["NEW", "CONTACTED", "QUALIFIED", "PROPOSAL_SENT", "WON", "LOST"])(
    "accepts the valid status %s",
    async (status) => {
      session.mockResolvedValue(ADMIN);
      const res = await PATCH(patchReq({ status }), ctx());
      expect(res.status).toBe(200);
      expect(leadUpdate).toHaveBeenCalledWith({
        where: { id: "lead-1" },
        data: { status },
      });
    }
  );

  it.each([
    [{ status: "GARBAGE" }, "status"],
    [{ status: "new" }, "status"],
    [{ email: "not-an-email" }, "email"],
    [{ name: "   " }, "name"],
    [{ value: -1 }, "value"],
    [{ value: "lots" }, "value"],
  ])("rejects invalid update %j with a field error", async (body, field) => {
    session.mockResolvedValue(ADMIN);
    const res = await PATCH(patchReq(body), ctx());
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.message).toBe("Validation error");
    expect(data.errors[field]).toBeDefined();
    expect(leadUpdate).not.toHaveBeenCalled();
  });

  it("accepts a zero value and clearing nullable fields", async () => {
    session.mockResolvedValue(ADMIN);
    const res = await PATCH(
      patchReq({ value: 0, phone: null, company: null }),
      ctx()
    );
    expect(res.status).toBe(200);
    expect(leadUpdate).toHaveBeenCalledWith({
      where: { id: "lead-1" },
      data: { value: 0, phone: null, company: null },
    });
  });

  it("logs an UPDATE activity when the status changes", async () => {
    session.mockResolvedValue(MEMBER);
    const res = await PATCH(patchReq({ status: "CONTACTED" }), ctx());
    expect(res.status).toBe(200);
    expect(activityCreate).toHaveBeenCalledWith({
      data: {
        leadId: "lead-1",
        actorId: "member-id",
        action: "UPDATE",
        details: "Status changed from NEW to CONTACTED",
      },
    });
  });

  it("does not log an activity when nothing tracked changes", async () => {
    session.mockResolvedValue(MEMBER);
    await PATCH(patchReq({ status: "NEW", name: "Ada Lovelace" }), ctx());
    expect(activityCreate).not.toHaveBeenCalled();
  });

  it("forbids a MEMBER from reassigning their lead", async () => {
    session.mockResolvedValue(MEMBER);
    const res = await PATCH(patchReq({ assignedToId: "admin-id" }), ctx());
    expect(res.status).toBe(403);
    expect(leadUpdate).not.toHaveBeenCalled();
  });

  it("allows a MEMBER to send their own id as assignee (no-op)", async () => {
    session.mockResolvedValue(MEMBER);
    userFindUnique.mockResolvedValue({ id: "member-id" });
    const res = await PATCH(patchReq({ assignedToId: "member-id" }), ctx());
    expect(res.status).toBe(200);
  });

  it("allows an ADMIN to reassign to an existing user and logs it", async () => {
    session.mockResolvedValue(ADMIN);
    userFindUnique.mockResolvedValue({ id: "other-id" });
    const res = await PATCH(patchReq({ assignedToId: "other-id" }), ctx());
    expect(res.status).toBe(200);
    expect(userFindUnique).toHaveBeenCalledWith({
      where: { id: "other-id" },
      select: { id: true },
    });
    expect(activityCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ details: "Assignment updated" }),
      })
    );
  });

  it("rejects assignment to a nonexistent user with 400", async () => {
    session.mockResolvedValue(ADMIN);
    userFindUnique.mockResolvedValue(null);
    const res = await PATCH(patchReq({ assignedToId: "ghost" }), ctx());
    expect(res.status).toBe(400);
    expect((await res.json()).errors.assignedToId).toContain(
      "Assignee not found"
    );
    expect(leadUpdate).not.toHaveBeenCalled();
  });

  it("allows an ADMIN to unassign a lead without a user lookup", async () => {
    session.mockResolvedValue(ADMIN);
    const res = await PATCH(patchReq({ assignedToId: null }), ctx());
    expect(res.status).toBe(200);
    expect(userFindUnique).not.toHaveBeenCalled();
  });

  it("returns 500 when the update throws", async () => {
    const consoleSpy = jest
      .spyOn(console, "error")
      .mockImplementation(() => {});
    session.mockResolvedValue(ADMIN);
    leadUpdate.mockRejectedValue(new Error("db down"));
    expect((await PATCH(patchReq({ name: "Ada" }), ctx())).status).toBe(500);
    consoleSpy.mockRestore();
  });
});

describe("DELETE /api/leads/[id]", () => {
  const deleteReq = () =>
    new NextRequest("http://localhost/api/leads/lead-1", {
      method: "DELETE",
    });

  it("returns 401 when unauthenticated", async () => {
    session.mockResolvedValue(null);
    expect((await DELETE(deleteReq(), ctx())).status).toBe(401);
    expect(leadDelete).not.toHaveBeenCalled();
  });

  it("forbids a MEMBER from deleting even their own lead", async () => {
    session.mockResolvedValue(MEMBER);
    expect((await DELETE(deleteReq(), ctx())).status).toBe(403);
    expect(leadDelete).not.toHaveBeenCalled();
  });

  it("returns 404 when an ADMIN deletes a missing lead", async () => {
    session.mockResolvedValue(ADMIN);
    leadFindUnique.mockResolvedValue(null);
    expect((await DELETE(deleteReq(), ctx("missing"))).status).toBe(404);
    expect(leadDelete).not.toHaveBeenCalled();
  });

  it("deletes the lead for an ADMIN", async () => {
    session.mockResolvedValue(ADMIN);
    const res = await DELETE(deleteReq(), ctx());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      message: "Lead deleted successfully",
    });
    expect(leadDelete).toHaveBeenCalledWith({ where: { id: "lead-1" } });
  });
});
