import { leadCaptureSchema } from "@/lib/validations/lead";

describe("leadCaptureSchema", () => {
  it("accepts a minimal valid lead (name + email only)", () => {
    const result = leadCaptureSchema.safeParse({
      name: "Ada Lovelace",
      email: "ada@example.com",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toEqual({
        name: "Ada Lovelace",
        email: "ada@example.com",
      });
    }
  });

  it("accepts optional phone and company when provided", () => {
    const result = leadCaptureSchema.safeParse({
      name: "Ada Lovelace",
      email: "ada@example.com",
      phone: "+91 98765 43210",
      company: "Analytical Engines Ltd",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.phone).toBe("+91 98765 43210");
      expect(result.data.company).toBe("Analytical Engines Ltd");
    }
  });

  it("trims surrounding whitespace from every field", () => {
    const result = leadCaptureSchema.safeParse({
      name: "  Ada Lovelace  ",
      email: "  ada@example.com  ",
      phone: "  12345  ",
      company: "  Acme  ",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toEqual({
        name: "Ada Lovelace",
        email: "ada@example.com",
        phone: "12345",
        company: "Acme",
      });
    }
  });

  it("rejects a whitespace-only name", () => {
    const result = leadCaptureSchema.safeParse({
      name: "   ",
      email: "ada@example.com",
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.flatten().fieldErrors.name).toContain(
        "Name is required"
      );
    }
  });

  it("rejects an empty name", () => {
    expect(
      leadCaptureSchema.safeParse({ name: "", email: "ada@example.com" })
        .success
    ).toBe(false);
  });

  it("rejects a missing name", () => {
    expect(
      leadCaptureSchema.safeParse({ email: "ada@example.com" }).success
    ).toBe(false);
  });

  it("rejects a missing email", () => {
    expect(leadCaptureSchema.safeParse({ name: "Ada" }).success).toBe(false);
  });

  it.each([
    "not-an-email",
    "ada@",
    "@example.com",
    "ada example.com",
    "ada@example",
  ])("rejects invalid email %j", (email) => {
    const result = leadCaptureSchema.safeParse({ name: "Ada", email });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.flatten().fieldErrors.email).toContain(
        "Invalid email address"
      );
    }
  });

  it("rejects non-string field values", () => {
    expect(
      leadCaptureSchema.safeParse({ name: 42, email: "ada@example.com" })
        .success
    ).toBe(false);
    expect(
      leadCaptureSchema.safeParse({ name: "Ada", email: null }).success
    ).toBe(false);
    expect(
      leadCaptureSchema.safeParse({
        name: "Ada",
        email: "ada@example.com",
        phone: 9876543210,
      }).success
    ).toBe(false);
  });

  it("strips unknown keys instead of passing them through", () => {
    const result = leadCaptureSchema.safeParse({
      name: "Ada",
      email: "ada@example.com",
      status: "WON",
      assignedToId: "someone-else",
      value: 999999,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).not.toHaveProperty("status");
      expect(result.data).not.toHaveProperty("assignedToId");
      expect(result.data).not.toHaveProperty("value");
    }
  });

  it("allows empty optional fields (form submits blank inputs)", () => {
    const result = leadCaptureSchema.safeParse({
      name: "Ada",
      email: "ada@example.com",
      phone: "",
      company: "   ",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.phone).toBe("");
      expect(result.data.company).toBe("");
    }
  });
});
