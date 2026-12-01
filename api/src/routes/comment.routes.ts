import { Router } from "express";

import type { RequestHandler } from "express";

import type { CommentController } from "../controllers/comment.controller.js";
import {
  validateBody,
  validateParams,
  validateQuery,
} from "../middleware/validate.js";
import {
  commentTaskParamsSchema,
  type CommentTaskParams,
  createCommentSchema,
  type CreateCommentInput,
  listCommentsQuerySchema,
} from "../schemas/comment.schema.js";

export function createCommentRouter(
  commentController: CommentController,
  authenticate: RequestHandler,
): Router {
  const router = Router();

  router.post<CommentTaskParams, unknown, CreateCommentInput>(
    "/tasks/:taskId/comments",
    authenticate,
    validateParams(commentTaskParamsSchema),
    validateBody(createCommentSchema),
    commentController.create,
  );

  router.get<CommentTaskParams>(
    "/tasks/:taskId/comments",
    authenticate,
    validateParams(commentTaskParamsSchema),
    validateQuery(listCommentsQuerySchema),
    commentController.list,
  );

  return router;
}
