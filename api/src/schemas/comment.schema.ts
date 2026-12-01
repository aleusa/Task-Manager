import { z } from "zod";

import { databaseIdSchema } from "./common.schema.js";

export const commentTaskParamsSchema = z.strictObject({
  taskId: databaseIdSchema,
});

export const createCommentSchema = z.strictObject({
  body: z.string().trim().min(1).max(2_000),
});

const commentPageLimitSchema = z.preprocess(
  (value) => value ?? "20",
  z
    .string()
    .regex(/^[1-9]\d*$/, "Must be a positive integer")
    .transform(Number)
    .pipe(z.number().int().min(1).max(100)),
);

export const listCommentsQuerySchema = z.strictObject({
  limit: commentPageLimitSchema,
  cursor: z.string().min(1).max(512).optional(),
});

export type CommentTaskParams = z.infer<typeof commentTaskParamsSchema>;
export type CreateCommentInput = z.infer<typeof createCommentSchema>;
export type ListCommentsQuery = z.infer<typeof listCommentsQuerySchema>;
