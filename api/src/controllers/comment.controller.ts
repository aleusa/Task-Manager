import type { RequestHandler } from "express";

import type {
  CommentTaskParams,
  CreateCommentInput,
} from "../schemas/comment.schema.js";
import type { CommentService } from "../services/comment.service.js";

export class CommentController {
  constructor(private readonly commentService: CommentService) {}

  create: RequestHandler<CommentTaskParams, unknown, CreateCommentInput> = async (
    request,
    response,
  ) => {
    const comment = await this.commentService.createComment(
      request.auth,
      request.params.taskId,
      request.body,
    );

    response.status(201).json({ data: comment });
  };

  list: RequestHandler<CommentTaskParams> = async (request, response) => {
    const comments = await this.commentService.listComments(
      request.auth,
      request.params.taskId,
    );

    response.status(200).json({ data: comments });
  };
}
