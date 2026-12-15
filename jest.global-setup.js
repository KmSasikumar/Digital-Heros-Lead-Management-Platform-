/**
 * Prepares an ephemeral SQLite database for the integration-style tests
 * (__tests__/api/leads-hardening.test.ts), which run the real Prisma client
 * against seeded fixtures instead of mocks.
 *
 * The database file is recreated from scratch on every test run and
 * DATABASE_URL is forced to it, so `npm test` never reads or writes a
 * developer's dev.db (or any real data) and passes from a clean clone.
 */
/* eslint-disable @typescript-eslint/no-require-imports -- Jest loads
   globalSetup as plain CommonJS, outside the Next.js/TS module graph. */
const { execSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const TEST_DATABASE_URL = "file:./test.db";

module.exports = async function globalSetup() {
  process.env.DATABASE_URL = TEST_DATABASE_URL;

  const rootDir = __dirname;
  for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    fs.rmSync(path.join(rootDir, `test.db${suffix}`), { force: true });
  }

  execSync("npx prisma db push", {
    cwd: rootDir,
    stdio: "pipe",
    env: {
      ...process.env,
      DATABASE_URL: TEST_DATABASE_URL,
      CHECKPOINT_DISABLE: "1",
    },
  });

  const { PrismaClient } = require("@prisma/client");
  const { PrismaBetterSqlite3 } = require("@prisma/adapter-better-sqlite3");
  const prisma = new PrismaClient({
    adapter: new PrismaBetterSqlite3({ url: TEST_DATABASE_URL }),
  });

  try {
    const admin = await prisma.user.create({
      data: {
        name: "Test Admin",
        email: "admin@test.dev",
        passwordHash: "test-fixture-not-a-real-hash",
        role: "ADMIN",
      },
    });
    const member = await prisma.user.create({
      data: {
        name: "Test Member",
        email: "member@test.dev",
        passwordHash: "test-fixture-not-a-real-hash",
        role: "MEMBER",
      },
    });
    // A user with no display name: the dashboard must fall back to email.
    await prisma.user.create({
      data: {
        name: null,
        email: "noname@test.dev",
        passwordHash: "test-fixture-not-a-real-hash",
        role: "MEMBER",
      },
    });

    await prisma.lead.create({
      data: {
        name: "Lead One",
        email: "one@x.dev",
        status: "NEW",
        assignedToId: member.id,
        source: "Test Fixture",
      },
    });
    await prisma.lead.create({
      data: {
        name: "Lead Two",
        email: "two@x.dev",
        status: "CONTACTED",
        assignedToId: admin.id,
        source: "Test Fixture",
      },
    });
  } finally {
    await prisma.$disconnect();
  }
};
