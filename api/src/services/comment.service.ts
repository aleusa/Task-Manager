import { z } from "zod";

import {
  BadRequestError,
  ResourceNotFoundError,
} from "../errors/http-error.js";
import type {
  CommentPageRequest,
  CommentRecord,
  CommentRepository,
} from "../repositories/comment.repository.js";
import type {
  CreateCommentInput,
  ListCommentsQuery,
} from "../schemas/comment.schema.js";
import { databaseIdSchema } from "../schemas/common.schema.js";
import type { AuthContext } from "../types/auth.js";

const exactTimestampPattern =
  /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})\.(\d{6})Z$/;

const cursorPayloadSchema = z.strictObject({
  v: z.literal(1),
  taskId: databaseIdSchema,
  createdAt: z.string().refine(isExactTimestamp, "Timestamp is invalid"),
  id: databaseIdSchema,
});

interface CommentListPage {
  comments: CommentRecord[];
  nextCursor: string | null;
}

function isExactTimestamp(value: string): boolean {
  const match = exactTimestampPattern.exec(value);
  if (!match) {
    return false;
  }

  const [, wholeSeconds, microseconds] = match;
  if (!wholeSeconds || !microseconds) {
    return false;
  }

  const millisecondTimestamp = `${wholeSeconds}.${microseconds.slice(0, 3)}Z`;
  const parsed = new Date(millisecondTimestamp);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString() === millisecondTimestamp
  );
}

export class CommentService {
  constructor(private readonly commentRepository: CommentRepository) {}

  async createComment(
    auth: AuthContext,
    taskId: string,
    input: CreateCommentInput,
  ): Promise<CommentRecord> {
    const comment = await this.commentRepository.createForOrganization(
      taskId,
      auth.currentOrganizationId,
      auth.currentUserId,
      input,
    );

    if (!comment) {
      throw new ResourceNotFoundError("Task not found");
    }

    return comment;
  }

  async listComments(
    auth: AuthContext,
    taskId: string,
    input: ListCommentsQuery,
  ): Promise<CommentListPage> {
    const after = input.cursor
      ? this.decodeCursor(input.cursor, taskId)
      : undefined;
    const pageRequest: CommentPageRequest = after
      ? { limit: input.limit, after }
      : { limit: input.limit };
    const page = await this.commentRepository.listForOrganization(
      taskId,
      auth.currentOrganizationId,
      auth.currentUserId,
      pageRequest,
    );

    if (!page) {
      throw new ResourceNotFoundError("Task not found");
    }

    const lastComment = page.comments.at(-1);
    const nextCursor =
      page.hasMore && lastComment
        ? this.encodeCursor(taskId, lastComment.cursorCreatedAt, lastComment.id)
        : null;

    return {
      comments: page.comments.map(({ cursorCreatedAt: _, ...comment }) => comment),
      nextCursor,
    };
  }

  private decodeCursor(
    cursor: string,
    taskId: string,
  ): NonNullable<CommentPageRequest["after"]> {
    try {
      if (
        cursor.length > 512 ||
        !/^[A-Za-z0-9_-]+$/.test(cursor)
      ) {
        throw new Error("Cursor encoding is invalid");
      }

      const decoded = Buffer.from(cursor, "base64url");
      if (decoded.toString("base64url") !== cursor) {
        throw new Error("Cursor encoding is not canonical");
      }

      const payload = cursorPayloadSchema.parse(
        JSON.parse(decoded.toString("utf8")) as unknown,
      );
      if (payload.taskId !== taskId) {
        throw new Error("Cursor belongs to another task");
      }

      return { createdAt: payload.createdAt, id: payload.id };
    } catch {
      throw new BadRequestError("Cursor is invalid");
    }
  }

  private encodeCursor(
    taskId: string,
    createdAt: string,
    id: string,
  ): string {
    const payload = cursorPayloadSchema.parse({
      v: 1,
      taskId,
      createdAt,
      id,
    });
    return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  }
}
