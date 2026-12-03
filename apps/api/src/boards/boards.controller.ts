import {
  BadRequestException,
  Controller,
  Get,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';

import { ClerkAuthGuard } from '../auth/clerk-auth.guard';
import { CurrentUserId } from '../auth/current-user-id.decorator';
import { BoardsService } from './boards.service';

@Controller('boards')
@UseGuards(ClerkAuthGuard)
export class BoardsController {
  constructor(private readonly boardsService: BoardsService) {}

  @Get()
  findAll(@CurrentUserId() userId: string) {
    return this.boardsService.findAll(userId);
  }

  @Get(':boardId/changes')
  findChanges(
    @CurrentUserId() userId: string,
    @Param('boardId') boardId: string,
    @Query('after') after?: string,
  ) {
    const cursor = after === undefined ? 0 : Number(after);

    if (
      (after !== undefined &&
        (typeof after !== 'string' || !/^\d+$/.test(after))) ||
      !Number.isSafeInteger(cursor) ||
      cursor > 2_147_483_647
    ) {
      throw new BadRequestException('after must be a non-negative integer.');
    }

    return this.boardsService.findChanges(userId, boardId, cursor);
  }
}
