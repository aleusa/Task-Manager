import { ResourceNotFoundError } from "../errors/http-error.js";
import type {
  CommentRecord,
  CommentRepository,
} from "../repositories/comment.repository.js";
import type { CreateCommentInput } from "../schemas/comment.schema.js";
import type { AuthContext } from "../types/auth.js";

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
  ): Promise<CommentRecord[]> {
    const comments = await this.commentRepository.listForOrganization(
      taskId,
      auth.currentOrganizationId,
      auth.currentUserId,
    );

    if (!comments) {
      throw new ResourceNotFoundError("Task not found");
    }

    return comments;
  }
}
