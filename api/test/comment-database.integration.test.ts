import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

import type { QueryResultRow } from "pg";
import request from "supertest";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { app } from "../src/app.js";
import { databasePool } from "../src/config/database.js";

interface CommentCountRow extends QueryResultRow {
  count: number;
}

const sessionTokens = {
  admin: "a".repeat(43),
  manager: "b".repeat(43),
  member: "c".repeat(43),
  otherOrganization: "d".repeat(43),
} as const;

function hashSessionToken(sessionToken: string): string {
  return createHash("sha256").update(sessionToken).digest("hex");
}

async function clearTestData(): Promise<void> {
  await databasePool.query(`
    TRUNCATE TABLE
      task_comments,
      tasks,
      sessions,
      projects,
      organization_memberships,
      users,
      organizations
    RESTART IDENTITY CASCADE
  `);
}

async function countTaskComments(taskId: string): Promise<number> {
  const result = await databasePool.query<CommentCountRow>(
    `
      SELECT COUNT(*)::int AS count
      FROM task_comments
      WHERE task_id = $1::bigint
    `,
    [taskId],
  );

  return result.rows[0]?.count ?? 0;
}

async function seedOrganizationsAndTasks(): Promise<void> {
  await databasePool.query(`
    INSERT INTO organizations (id, name)
    VALUES
      (10, 'Organization 10'),
      (20, 'Organization 20');

    INSERT INTO users (id, email, password_hash)
    VALUES
      (1, 'admin-org-10@example.com', 'unused'),
      (2, 'manager-org-10@example.com', 'unused'),
      (3, 'member-org-10@example.com', 'unused'),
      (4, 'member-org-20@example.com', 'unused');

    INSERT INTO organization_memberships (organization_id, user_id, role)
    VALUES
      (10, 1, 'ADMIN'),
      (10, 2, 'MANAGER'),
      (10, 3, 'MEMBER'),
      (20, 4, 'MEMBER');

    INSERT INTO projects (id, organization_id, name)
    VALUES
      (100, 10, 'Organization 10 project'),
      (200, 20, 'Organization 20 project');

    INSERT INTO tasks (id, project_id, title, created_by)
    VALUES
      (500, 100, 'Organization 10 task', 1),
      (600, 200, 'Organization 20 task', 4);
  `);

  await databasePool.query(
    `
      INSERT INTO sessions (
        token_hash,
        user_id,
        organization_id,
        expires_at
      )
      VALUES
        ($1, 1, 10, NOW() + INTERVAL '1 hour'),
        ($2, 2, 10, NOW() + INTERVAL '1 hour'),
        ($3, 3, 10, NOW() + INTERVAL '1 hour'),
        ($4, 4, 20, NOW() + INTERVAL '1 hour')
    `,
    [
      hashSessionToken(sessionTokens.admin),
      hashSessionToken(sessionTokens.manager),
      hashSessionToken(sessionTokens.member),
      hashSessionToken(sessionTokens.otherOrganization),
    ],
  );
}

describe("task comment database contract", () => {
  beforeAll(async () => {
    const schemaUrl = new URL("../database/001_initial.sql", import.meta.url);
    const schema = await readFile(schemaUrl, "utf8");
    await databasePool.query(schema);
  });

  beforeEach(async () => {
    await clearTestData();
    await seedOrganizationsAndTasks();
  });

  afterEach(async () => {
    await clearTestData();
  });

  it.each([
    ["ADMIN", sessionTokens.admin, "1"],
    ["MANAGER", sessionTokens.manager, "2"],
    ["MEMBER", sessionTokens.member, "3"],
  ])(
    "allows an authenticated %s to create a comment with a trusted author",
    async (_role, sessionToken, expectedAuthorId) => {
      const response = await request(app)
        .post("/tasks/500/comments")
        .set("Cookie", `sid=${sessionToken}`)
        .send({ body: "  A useful comment  " });

      expect(response.status).toBe(201);
      expect(response.body).toEqual({
        data: {
          id: expect.any(String),
          taskId: "500",
          authorId: expectedAuthorId,
          body: "A useful comment",
          createdAt: expect.any(String),
        },
      });
      expect(Number.isNaN(Date.parse(response.body.data.createdAt))).toBe(false);
    },
  );

  it("lets an unassigned member list comments and returns an empty list when none exist", async () => {
    const response = await request(app)
      .get("/tasks/500/comments")
      .set("Cookie", `sid=${sessionTokens.member}`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ data: [] });
  });

  it("lists comments by creation time and then id", async () => {
    await databasePool.query(`
      INSERT INTO task_comments (id, task_id, author_id, body, created_at)
      VALUES
        (903, 500, 1, 'Third', '2030-01-02T12:00:00Z'),
        (901, 500, 3, 'First', '2030-01-01T12:00:00Z'),
        (902, 500, 2, 'Second', '2030-01-02T12:00:00Z');
    `);

    const response = await request(app)
      .get("/tasks/500/comments")
      .set("Cookie", `sid=${sessionTokens.member}`);

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual([
      {
        id: "901",
        taskId: "500",
        authorId: "3",
        body: "First",
        createdAt: "2030-01-01T12:00:00.000Z",
      },
      {
        id: "902",
        taskId: "500",
        authorId: "2",
        body: "Second",
        createdAt: "2030-01-02T12:00:00.000Z",
      },
      {
        id: "903",
        taskId: "500",
        authorId: "1",
        body: "Third",
        createdAt: "2030-01-02T12:00:00.000Z",
      },
    ]);
  });

  it.each([
    ["create", "post"],
    ["list", "get"],
  ] as const)("requires authentication to %s comments", async (_name, method) => {
    const pendingRequest = request(app)[method]("/tasks/500/comments");
    const response =
      method === "post"
        ? await pendingRequest.send({ body: "Comment" })
        : await pendingRequest;

    expect(response.status).toBe(401);
    expect(response.body).toEqual({
      error: {
        code: "AUTHENTICATION_REQUIRED",
        message: "Authentication required",
      },
    });
  });

  it.each([
    ["missing body", {}],
    ["empty body", { body: "" }],
    ["whitespace-only body", { body: "   " }],
    ["oversized body", { body: "x".repeat(2_001) }],
    ["unexpected author", { body: "Comment", authorId: "4" }],
    ["unexpected organization", { body: "Comment", organizationId: "20" }],
  ])("rejects an invalid create request with %s", async (_name, body) => {
    const countBefore = await countTaskComments("500");

    const response = await request(app)
      .post("/tasks/500/comments")
      .set("Cookie", `sid=${sessionTokens.member}`)
      .send(body);

    const countAfter = await countTaskComments("500");

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(countAfter).toBe(countBefore);
  });

  it.each(["0", "-1", "not-an-id"])(
    "rejects invalid task id %s for create and list",
    async (taskId) => {
      const createResponse = await request(app)
        .post(`/tasks/${taskId}/comments`)
        .set("Cookie", `sid=${sessionTokens.member}`)
        .send({ body: "Comment" });
      const listResponse = await request(app)
        .get(`/tasks/${taskId}/comments`)
        .set("Cookie", `sid=${sessionTokens.member}`);

      expect(createResponse.status).toBe(400);
      expect(createResponse.body.error.code).toBe("VALIDATION_ERROR");
      expect(listResponse.status).toBe(400);
      expect(listResponse.body.error.code).toBe("VALIDATION_ERROR");
    },
  );

  it("makes nonexistent and cross-organization create failures indistinguishable and inserts nothing", async () => {
    const countBefore = await countTaskComments("500");

    const nonexistentResponse = await request(app)
      .post("/tasks/999/comments")
      .set("Cookie", `sid=${sessionTokens.member}`)
      .send({ body: "Cannot be stored" });
    const crossTenantResponse = await request(app)
      .post("/tasks/500/comments")
      .set("Cookie", `sid=${sessionTokens.otherOrganization}`)
      .send({ body: "Cannot be stored" });

    const countAfter = await countTaskComments("500");

    expect(nonexistentResponse.status).toBe(404);
    expect(nonexistentResponse.body.error.code).toBe("RESOURCE_NOT_FOUND");
    expect(crossTenantResponse.status).toBe(404);
    expect(crossTenantResponse.body).toEqual(nonexistentResponse.body);
    expect(countAfter).toBe(countBefore);
  });

  it("makes nonexistent and cross-organization list failures indistinguishable and leaks no comments", async () => {
    await databasePool.query(`
      INSERT INTO task_comments (task_id, author_id, body)
      VALUES (500, 1, 'Organization 10 secret');
    `);

    const nonexistentResponse = await request(app)
      .get("/tasks/999/comments")
      .set("Cookie", `sid=${sessionTokens.otherOrganization}`);
    const crossTenantResponse = await request(app)
      .get("/tasks/500/comments")
      .set("Cookie", `sid=${sessionTokens.otherOrganization}`);

    expect(nonexistentResponse.status).toBe(404);
    expect(nonexistentResponse.body.error.code).toBe("RESOURCE_NOT_FOUND");
    expect(crossTenantResponse.status).toBe(404);
    expect(crossTenantResponse.body).toEqual(nonexistentResponse.body);
    expect(JSON.stringify(crossTenantResponse.body)).not.toContain(
      "Organization 10 secret",
    );
  });
});
