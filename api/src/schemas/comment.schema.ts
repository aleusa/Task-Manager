import { z } from "zod";

import { databaseIdSchema } from "./common.schema.js";

export const commentTaskParamsSchema = z.strictObject({
  taskId: databaseIdSchema,
});

export const createCommentSchema = z.strictObject({
  body: z.string().trim().min(1).max(2_000),
});

export type CommentTaskParams = z.infer<typeof commentTaskParamsSchema>;
export type CreateCommentInput = z.infer<typeof createCommentSchema>;
