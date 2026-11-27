import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const authRepository = vi.hoisted(() => ({
  findActiveSession: vi.fn(),
}));

const commentRepository = vi.hoisted(() => ({
  createForOrganization: vi.fn(),
  listForOrganization: vi.fn(),
}));

vi.mock("../src/repositories/auth.repository.js", () => ({
  AuthRepository: class {
    findActiveSession = authRepository.findActiveSession;
  },
}));

vi.mock("../src/repositories/comment.repository.js", () => ({
  CommentRepository: class {
    createForOrganization = commentRepository.createForOrganization;
    listForOrganization = commentRepository.listForOrganization;
  },
}));

import { app } from "../src/app.js";

const sessionToken = "a".repeat(43);
const authenticatedUser = {
  userId: "3",
  organizationId: "10",
};

describe("task comment HTTP contract", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    authRepository.findActiveSession.mockResolvedValue(authenticatedUser);
  });

  it("creates a trimmed comment using only the authenticated tenant and author", async () => {
    const createdComment = {
      id: "901",
      taskId: "500",
      authorId: "3",
      body: "A useful comment",
      createdAt: "2030-01-01T12:00:00.000Z",
    };
    commentRepository.createForOrganization.mockResolvedValue(createdComment);

    const response = await request(app)
      .post("/tasks/500/comments")
      .set("Cookie", `sid=${sessionToken}`)
      .send({ body: "  A useful comment  " });

    expect(response.status).toBe(201);
    expect(response.body).toEqual({ data: createdComment });
    expect(commentRepository.createForOrganization).toHaveBeenCalledWith(
      "500",
      "10",
      "3",
      { body: "A useful comment" },
    );
  });

  it("lists comments for an accessible task", async () => {
    const comments = [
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
        authorId: "1",
        body: "Second",
        createdAt: "2030-01-02T12:00:00.000Z",
      },
    ];
    commentRepository.listForOrganization.mockResolvedValue(comments);

    const response = await request(app)
      .get("/tasks/500/comments")
      .set("Cookie", `sid=${sessionToken}`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ data: comments });
    expect(commentRepository.listForOrganization).toHaveBeenCalledWith(
      "500",
      "10",
      "3",
    );
  });

  it("returns an empty list for an accessible task without comments", async () => {
    commentRepository.listForOrganization.mockResolvedValue([]);

    const response = await request(app)
      .get("/tasks/500/comments")
      .set("Cookie", `sid=${sessionToken}`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ data: [] });
  });

  it.each([
    ["missing body", {}],
    ["empty body", { body: "" }],
    ["whitespace-only body", { body: "   " }],
    ["oversized body", { body: "x".repeat(2_001) }],
    ["unexpected author", { body: "Comment", authorId: "99" }],
    ["unexpected organization", { body: "Comment", organizationId: "20" }],
  ])("rejects a create request with %s before persistence", async (_name, body) => {
    const response = await request(app)
      .post("/tasks/500/comments")
      .set("Cookie", `sid=${sessionToken}`)
      .send(body);

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(commentRepository.createForOrganization).not.toHaveBeenCalled();
  });

  it.each(["0", "-1", "not-an-id"])(
    "rejects invalid task id %s before persistence",
    async (taskId) => {
      const createResponse = await request(app)
        .post(`/tasks/${taskId}/comments`)
        .set("Cookie", `sid=${sessionToken}`)
        .send({ body: "Comment" });
      const listResponse = await request(app)
        .get(`/tasks/${taskId}/comments`)
        .set("Cookie", `sid=${sessionToken}`);

      expect(createResponse.status).toBe(400);
      expect(createResponse.body.error.code).toBe("VALIDATION_ERROR");
      expect(listResponse.status).toBe(400);
      expect(listResponse.body.error.code).toBe("VALIDATION_ERROR");
      expect(commentRepository.createForOrganization).not.toHaveBeenCalled();
      expect(commentRepository.listForOrganization).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["create", "post"],
    ["list", "get"],
  ] as const)("requires authentication to %s comments", async (_name, method) => {
    authRepository.findActiveSession.mockResolvedValue(null);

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
    expect(commentRepository.createForOrganization).not.toHaveBeenCalled();
    expect(commentRepository.listForOrganization).not.toHaveBeenCalled();
  });

  it("uses the same not-found response for nonexistent and cross-tenant creates", async () => {
    commentRepository.createForOrganization.mockResolvedValue(null);

    const nonexistentResponse = await request(app)
      .post("/tasks/999/comments")
      .set("Cookie", `sid=${sessionToken}`)
      .send({ body: "Comment" });
    const crossTenantResponse = await request(app)
      .post("/tasks/500/comments")
      .set("Cookie", `sid=${sessionToken}`)
      .send({ body: "Comment" });

    expect(nonexistentResponse.status).toBe(404);
    expect(nonexistentResponse.body.error.code).toBe("RESOURCE_NOT_FOUND");
    expect(crossTenantResponse.status).toBe(404);
    expect(crossTenantResponse.body).toEqual(nonexistentResponse.body);
  });

  it("uses the same not-found response for nonexistent and cross-tenant lists", async () => {
    commentRepository.listForOrganization.mockResolvedValue(null);

    const nonexistentResponse = await request(app)
      .get("/tasks/999/comments")
      .set("Cookie", `sid=${sessionToken}`);
    const crossTenantResponse = await request(app)
      .get("/tasks/500/comments")
      .set("Cookie", `sid=${sessionToken}`);

    expect(nonexistentResponse.status).toBe(404);
    expect(nonexistentResponse.body.error.code).toBe("RESOURCE_NOT_FOUND");
    expect(crossTenantResponse.status).toBe(404);
    expect(crossTenantResponse.body).toEqual(nonexistentResponse.body);
  });
});
