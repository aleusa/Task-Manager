import type { Pool, QueryResultRow } from "pg";

import { databasePool } from "../config/database.js";
import type { CreateCommentInput } from "../schemas/comment.schema.js";

export interface CommentRecord {
  id: string;
  taskId: string;
  authorId: string;
  body: string;
  createdAt: string;
}

export interface CommentPage {
  comments: PaginatedCommentRecord[];
  hasMore: boolean;
}

export interface CommentPageRequest {
  limit: number;
  after?: {
    createdAt: string;
    id: string;
  };
}

export interface PaginatedCommentRecord extends CommentRecord {
  cursorCreatedAt: string;
}

interface CommentRow extends QueryResultRow {
  id: string;
  taskId: string;
  authorId: string;
  body: string;
  createdAt: Date;
}

interface ListedCommentRow extends QueryResultRow {
  id: string | null;
  taskId: string;
  authorId: string | null;
  body: string | null;
  createdAt: Date | null;
  cursorCreatedAt: string | null;
}

export class CommentRepository {
  constructor(private readonly database: Pick<Pool, "query"> = databasePool) {}

  async createForOrganization(
    taskId: string,
    organizationId: string,
    currentUserId: string,
    input: CreateCommentInput,
  ): Promise<CommentRecord | null> {
    const result = await this.database.query<CommentRow>(
      `
        INSERT INTO task_comments (task_id, author_id, body)
        SELECT task.id, $3::bigint, $4
        FROM tasks AS task
        JOIN projects AS project
          ON project.id = task.project_id
        WHERE task.id = $1::bigint
          AND project.organization_id = $2::bigint
          AND EXISTS (
            SELECT 1
            FROM organization_memberships AS actor_membership
            WHERE actor_membership.organization_id = $2::bigint
              AND actor_membership.user_id = $3::bigint
          )
        RETURNING
          id::text AS "id",
          task_id::text AS "taskId",
          author_id::text AS "authorId",
          body,
          created_at AS "createdAt"
      `,
      [taskId, organizationId, currentUserId, input.body],
    );

    const row = result.rows[0];
    return row ? this.toCommentRecord(row) : null;
  }

  async listForOrganization(
    taskId: string,
    organizationId: string,
    currentUserId: string,
    pageRequest: CommentPageRequest,
  ): Promise<CommentPage | null> {
    const result = await this.database.query<ListedCommentRow>(
      `
        WITH accessible_task AS (
          SELECT task.id
          FROM tasks AS task
          JOIN projects AS project
            ON project.id = task.project_id
          WHERE task.id = $1::bigint
            AND project.organization_id = $2::bigint
            AND EXISTS (
              SELECT 1
              FROM organization_memberships AS actor_membership
              WHERE actor_membership.organization_id = $2::bigint
                AND actor_membership.user_id = $3::bigint
            )
        )
        SELECT
          comment.id::text AS "id",
          accessible_task.id::text AS "taskId",
          comment.author_id::text AS "authorId",
          comment.body,
          comment.created_at AS "createdAt",
          to_char(
            comment.created_at AT TIME ZONE 'UTC',
            'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'
          ) AS "cursorCreatedAt"
        FROM accessible_task
        LEFT JOIN task_comments AS comment
          ON comment.task_id = accessible_task.id
          AND (
            $4::timestamptz IS NULL
            OR (comment.created_at, comment.id) > ($4::timestamptz, $5::bigint)
          )
        ORDER BY comment.created_at ASC, comment.id ASC
        LIMIT $6
      `,
      [
        taskId,
        organizationId,
        currentUserId,
        pageRequest.after?.createdAt ?? null,
        pageRequest.after?.id ?? null,
        pageRequest.limit + 1,
      ],
    );

    const firstRow = result.rows[0];
    if (!firstRow) {
      return null;
    }

    if (firstRow.id === null) {
      return { comments: [], hasMore: false };
    }

    const hasMore = result.rows.length > pageRequest.limit;
    return {
      comments: result.rows
        .slice(0, pageRequest.limit)
        .map((row) => this.toListedCommentRecord(row)),
      hasMore,
    };
  }

  private toCommentRecord(row: CommentRow): CommentRecord {
    return {
      ...row,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private toListedCommentRecord(row: ListedCommentRow): PaginatedCommentRecord {
    if (
      row.id === null ||
      row.authorId === null ||
      row.body === null ||
      row.createdAt === null ||
      row.cursorCreatedAt === null
    ) {
      throw new Error("Accessible task returned an invalid comment record");
    }

    return {
      id: row.id,
      taskId: row.taskId,
      authorId: row.authorId,
      body: row.body,
      createdAt: row.createdAt.toISOString(),
      cursorCreatedAt: row.cursorCreatedAt,
    };
  }
}
