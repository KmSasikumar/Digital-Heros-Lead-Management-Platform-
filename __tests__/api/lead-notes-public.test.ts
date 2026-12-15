/**
 * POST /api/leads/[id]/notes and POST /api/leads/public: access control,
 * validation, stored values and activity logging. Prisma and the session
 * are mocked, so no database is touched.
 */
import { NextRequest } from "next/server";
import { POST as postNote } from "@/app/api/leads/[id]/notes/route";
import { POST as postPublic } from "@/app/api/leads/public/route";
import { getServerSession } from "next-auth/next";
import { prisma } from "@/lib/prisma";

jest.mock("next-auth/next", () => ({ getServerSession: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  prisma: {
    lead: { findUnique: jest.fn(), create: jest.fn() },
    leadNote: { create: jest.fn() },
    activityLog: { create: jest.fn() },
  },
}));

const leadFindUnique = prisma.lead.findUnique as jest.Mock;
const leadCreate = prisma.lead.create as jest.Mock;
const noteCreate = prisma.leadNote.create as jest.Mock;
const activityCreate = prisma.activityLog.create as jest.Mock;
const session = getServerSession as jest.Mock;

const ADMIN = { user: { id: "admin-id", role: "ADMIN" } };
const MEMBER = { user: { id: "member-id", role: "MEMBER" } };
const OTHER_MEMBER = { user: { id: "other-id", role: "MEMBER" } };

const ctx = (id = "lead-1") => ({ params: Promise.resolve({ id }) });
const jsonReq = (url: string, body: Record<string, unknown>) =>
  new NextRequest(url, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
const noteReq = (body: Record<string, unknown>) =>
  jsonReq("http://localhost/api/leads/lead-1/notes", body);
const publicReq = (body: Record<string, unknown>) =>
  jsonReq("http://localhost/api/leads/public", body);

beforeEach(() => {
  jest.clearAllMocks();
  leadFindUnique.mockResolvedValue({
    id: "lead-1",
    assignedToId: "member-id",
  });
  noteCreate.mockImplementation(({ data }) =>
    Promise.resolve({ id: "note-1", ...data })
  );
  leadCreate.mockImplementation(({ data }) =>
    Promise.resolve({ id: "lead-new", ...data })
  );
  activityCreate.mockResolvedValue({});
});

describe("POST /api/leads/[id]/notes", () => {
  it("returns 401 when unauthenticated", async () => {
    session.mockResolvedValue(null);
    expect((await postNote(noteReq({ content: "hi" }), ctx())).status).toBe(
      401
    );
    expect(noteCreate).not.toHaveBeenCalled();
  });

  it("returns 404 for a missing lead", async () => {
    session.mockResolvedValue(ADMIN);
    leadFindUnique.mockResolvedValue(null);
    expect(
      (await postNote(noteReq({ content: "hi" }), ctx("missing"))).status
    ).toBe(404);
  });

  it("forbids a MEMBER from noting another member's lead", async () => {
    session.mockResolvedValue(OTHER_MEMBER);
    expect((await postNote(noteReq({ content: "hi" }), ctx())).status).toBe(
      403
    );
    expect(noteCreate).not.toHaveBeenCalled();
  });

  it.each([{ content: "" }, {}, { content: 42 }])(
    "rejects invalid note body %j with 400",
    async (body) => {
      session.mockResolvedValue(MEMBER);
      const res = await postNote(noteReq(body), ctx());
      expect(res.status).toBe(400);
      expect((await res.json()).errors.content).toBeDefined();
      expect(noteCreate).not.toHaveBeenCalled();
    }
  );

  it("creates the note for the assigned MEMBER and logs NOTE_ADDED", async () => {
    session.mockResolvedValue(MEMBER);
    const res = await postNote(
      noteReq({ content: "Called, asked for a quote" }),
      ctx()
    );
    expect(res.status).toBe(201);
    const data = await res.json();
    expect(data.message).toBe("Note added successfully");
    expect(data.note).toMatchObject({
      content: "Called, asked for a quote",
      leadId: "lead-1",
      authorId: "member-id",
    });
    expect(noteCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        include: {
          author: { select: { id: true, name: true, email: true } },
        },
      })
    );
    expect(activityCreate).toHaveBeenCalledWith({
      data: {
        leadId: "lead-1",
        actorId: "member-id",
        action: "NOTE_ADDED",
        details: "Added a note",
      },
    });
  });

  it("allows an ADMIN to note any lead", async () => {
    session.mockResolvedValue(ADMIN);
    const res = await postNote(noteReq({ content: "Reviewed" }), ctx());
    expect(res.status).toBe(201);
    expect(noteCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ authorId: "admin-id" }),
      })
    );
  });
});

describe("POST /api/leads/public", () => {
  it("captures a lead as NEW from the Public Form and logs CREATED", async () => {
    const res = await postPublic(
      publicReq({
        name: "Ada Lovelace",
        email: "ada@example.com",
        phone: "12345",
        company: "Acme",
      })
    );
    expect(res.status).toBe(201);
    expect(leadCreate).toHaveBeenCalledWith({
      data: {
        name: "Ada Lovelace",
        email: "ada@example.com",
        phone: "12345",
        company: "Acme",
        source: "Public Form",
        status: "NEW",
      },
    });
    expect(activityCreate).toHaveBeenCalledWith({
      data: {
        leadId: "lead-new",
        action: "CREATED",
        details: "Lead captured via public form",
      },
    });
    expect((await res.json()).message).toBe("Lead captured successfully");
  });

  it("stores trimmed values and nulls for omitted optional fields", async () => {
    const res = await postPublic(
      publicReq({ name: "  Ada  ", email: "  ada@example.com  " })
    );
    expect(res.status).toBe(201);
    expect(leadCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        name: "Ada",
        email: "ada@example.com",
        phone: null,
        company: null,
      }),
    });
  });

  it("stores nulls for blank optional fields", async () => {
    await postPublic(
      publicReq({
        name: "Ada",
        email: "ada@example.com",
        phone: "",
        company: "   ",
      })
    );
    expect(leadCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ phone: null, company: null }),
    });
  });

  it("ignores client-supplied status, value and assignee", async () => {
    const res = await postPublic(
      publicReq({
        name: "Ada",
        email: "ada@example.com",
        status: "WON",
        value: 999999,
        assignedToId: "admin-id",
      })
    );
    expect(res.status).toBe(201);
    const data = leadCreate.mock.calls[0][0].data;
    expect(data.status).toBe("NEW");
    expect(data).not.toHaveProperty("value");
    expect(data).not.toHaveProperty("assignedToId");
  });

  it.each([
    [{ email: "ada@example.com" }, "name"],
    [{ name: "   ", email: "ada@example.com" }, "name"],
    [{ name: "Ada" }, "email"],
    [{ name: "Ada", email: "not-an-email" }, "email"],
  ])("rejects invalid capture %j with a field error", async (body, field) => {
    const res = await postPublic(publicReq(body));
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.message).toBe("Validation error");
    expect(data.errors[field]).toBeDefined();
    expect(leadCreate).not.toHaveBeenCalled();
    expect(activityCreate).not.toHaveBeenCalled();
  });

  it("returns 500 when lead creation throws", async () => {
    const consoleSpy = jest
      .spyOn(console, "error")
      .mockImplementation(() => {});
    leadCreate.mockRejectedValue(new Error("db down"));
    const res = await postPublic(
      publicReq({ name: "Ada", email: "ada@example.com" })
    );
    expect(res.status).toBe(500);
    expect(activityCreate).not.toHaveBeenCalled();
    consoleSpy.mockRestore();
  });
});
