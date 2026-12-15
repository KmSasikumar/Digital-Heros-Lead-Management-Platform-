/**
 * GET /api/leads query handling: status/search filters, sorting whitelist,
 * pagination math and error paths. Prisma and the session are mocked, so
 * no database is touched.
 */
import { NextRequest } from "next/server";
import { GET } from "@/app/api/leads/route";
import { getServerSession } from "next-auth/next";
import { prisma } from "@/lib/prisma";

jest.mock("next-auth/next", () => ({ getServerSession: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  prisma: { lead: { findMany: jest.fn(), count: jest.fn() } },
}));

const findMany = prisma.lead.findMany as jest.Mock;
const count = prisma.lead.count as jest.Mock;
const session = getServerSession as jest.Mock;

const ADMIN = { user: { id: "admin-id", role: "ADMIN" } };
const MEMBER = { user: { id: "member-id", role: "MEMBER" } };

function get(query = "") {
  return GET(new NextRequest(`http://localhost/api/leads${query}`));
}

describe("GET /api/leads filtering", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    findMany.mockResolvedValue([]);
    count.mockResolvedValue(0);
  });

  it("returns 401 when the session has no user", async () => {
    session.mockResolvedValue({});
    const res = await get();
    expect(res.status).toBe(401);
    expect(findMany).not.toHaveBeenCalled();
  });

  it("passes the status filter through to Prisma", async () => {
    session.mockResolvedValue(ADMIN);
    const res = await get("?status=QUALIFIED");
    expect(res.status).toBe(200);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { status: "QUALIFIED" } })
    );
    expect(count).toHaveBeenCalledWith({ where: { status: "QUALIFIED" } });
  });

  it("searches name, email and company with an OR clause", async () => {
    session.mockResolvedValue(ADMIN);
    await get("?search=acme");
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          OR: [
            { name: { contains: "acme" } },
            { email: { contains: "acme" } },
            { company: { contains: "acme" } },
          ],
        },
      })
    );
  });

  it("combines member scoping with status and search filters", async () => {
    session.mockResolvedValue(MEMBER);
    await get("?status=NEW&search=ada");
    const where = findMany.mock.calls[0][0].where;
    expect(where.assignedToId).toBe("member-id");
    expect(where.status).toBe("NEW");
    expect(where.OR).toHaveLength(3);
  });

  it("includes the assignee summary in the query", async () => {
    session.mockResolvedValue(ADMIN);
    await get();
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        include: {
          assignedTo: { select: { id: true, name: true, email: true } },
        },
      })
    );
  });
});

describe("GET /api/leads sorting and pagination", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    findMany.mockResolvedValue([]);
    count.mockResolvedValue(0);
    session.mockResolvedValue(ADMIN);
  });

  it.each(["createdAt", "updatedAt", "name", "email", "status", "value"])(
    "allows sorting by whitelisted field %s",
    async (sortBy) => {
      await get(`?sortBy=${sortBy}&sortOrder=asc`);
      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({ orderBy: { [sortBy]: "asc" } })
      );
    }
  );

  it("falls back to createdAt desc for an unknown sort field and order", async () => {
    await get("?sortBy=passwordHash&sortOrder=sideways");
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ orderBy: { createdAt: "desc" } })
    );
  });

  it("defaults to page 1, limit 10, newest first", async () => {
    const res = await get();
    const data = await res.json();
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 0, take: 10 })
    );
    expect(data.pagination).toEqual({
      total: 0,
      page: 1,
      limit: 10,
      totalPages: 0,
    });
  });

  it("computes skip and totalPages for a later page", async () => {
    count.mockResolvedValue(95);
    const res = await get("?page=3&limit=20");
    const data = await res.json();
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 40, take: 20 })
    );
    expect(data.pagination).toEqual({
      total: 95,
      page: 3,
      limit: 20,
      totalPages: 5,
    });
  });

  it.each([
    ["?page=0", 1, 10],
    ["?page=-4", 1, 10],
    ["?page=abc", 1, 10],
    ["?limit=0", 1, 10],
    ["?limit=-1", 1, 10],
    ["?limit=xyz", 1, 10],
    ["?limit=101", 1, 100],
  ])("sanitizes pagination %s to page %i limit %i", async (query, page, limit) => {
    const res = await get(query);
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.pagination.page).toBe(page);
    expect(data.pagination.limit).toBe(limit);
  });

  it("returns the leads payload from Prisma unchanged", async () => {
    const leads = [{ id: "1", name: "Ada", status: "NEW" }];
    findMany.mockResolvedValue(leads);
    count.mockResolvedValue(1);
    const res = await get();
    const data = await res.json();
    expect(data.leads).toEqual(leads);
  });

  it("returns 500 when Prisma throws", async () => {
    const consoleSpy = jest
      .spyOn(console, "error")
      .mockImplementation(() => {});
    findMany.mockRejectedValue(new Error("db down"));
    const res = await get();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ message: "Internal server error" });
    consoleSpy.mockRestore();
  });
});
