import type { RequestHandler } from "express";

import type {
  CommentTaskParams,
  CreateCommentInput,
  ListCommentsQuery,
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
    const page = await this.commentService.listComments(
      request.auth,
      request.params.taskId,
      request.query as unknown as ListCommentsQuery,
    );

    response.status(200).json({ data: page });
  };
}
