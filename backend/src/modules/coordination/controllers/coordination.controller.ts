import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { IfMatch, IfMatchVersion, Idempotent, Roles, created, zodPipe } from '../../../common';
import { ContactNoteBody, EmptyBody, NoShowBody, NoShowUndoBody, PullForwardBody, SuggestionsQuery, type ContactNoteInput } from '../dto/coordination.schemas';
import { ContactNotesService } from '../services/contact-notes.service';
import { NoShowService } from '../services/no-show.service';
import { PullForwardService } from '../services/pull-forward.service';
import { ReadyService } from '../services/ready.service';

@Controller('visits/:id')
@Roles('ta')
export class CoordinationController {
  constructor(
    private readonly ready: ReadyService,
    private readonly noShow: NoShowService,
    private readonly pull: PullForwardService,
    private readonly notes: ContactNotesService,
  ) {}

  @Post('ready')
  @HttpCode(200)
  @IfMatch({ required: false })
  @Idempotent()
  mark(@Param('id') id: string, @Body(zodPipe(EmptyBody)) _b: unknown, @IfMatchVersion() v?: number) {
    return this.ready.set(id, true, v);
  }

  @Delete('ready')
  @IfMatch({ required: false })
  clear(@Param('id') id: string, @IfMatchVersion() v?: number) {
    return this.ready.set(id, false, v);
  }

  @Post('no-show')
  @HttpCode(200)
  @IfMatch({ required: false })
  @Idempotent()
  confirm(@Param('id') id: string, @Body(zodPipe(NoShowBody)) b: { note?: string }, @IfMatchVersion() v?: number) {
    return this.noShow.confirm(id, b.note, v);
  }

  @Post('no-show/undo')
  @HttpCode(200)
  @IfMatch({ required: false })
  @Idempotent()
  undo(@Param('id') id: string, @Body(zodPipe(NoShowUndoBody)) b: { reason: string }, @IfMatchVersion() v?: number) {
    return this.noShow.undo(id, b.reason, v);
  }

  @Get('pull-forward-suggestions')
  suggestions(@Param('id') id: string, @Query(zodPipe(SuggestionsQuery)) q: { limit: number }) {
    return this.pull.suggestions(id, q.limit);
  }

  @Post('pull-forward')
  @HttpCode(200)
  @IfMatch({ required: true })
  @Idempotent()
  apply(@Param('id') id: string, @Body(zodPipe(PullForwardBody)) b: { slotStart: Date; slotEnd?: Date; replacesVisitId?: string; notifyCandidate: boolean }, @IfMatchVersion() v: number) {
    return this.pull.apply(id, b, v);
  }

  @Get('contact-notes')
  listNotes(@Param('id') id: string) {
    return this.notes.list(id);
  }

  @Post('contact-notes')
  @Idempotent()
  async addNote(@Param('id') id: string, @Body(zodPipe(ContactNoteBody)) b: ContactNoteInput) {
    const n = await this.notes.create(id, b);
    return created(n, `/api/v1/visits/${id}/contact-notes`);
  }
}
