import { ApiProperty } from '@nestjs/swagger';
import { REASONS } from '../feedback/feedback.ts';
import { FILE_STATUSES, FILE_TYPES, STAGES } from '../library/types.ts';

// These classes only describe the responses for Swagger. present.ts builds the values.

export class ProgressDto {
  @ApiProperty({ enum: STAGES }) stage!: string;
  @ApiProperty({ type: Number, description: 'Of the whole job, 0 to 100' }) percent!: number;
}

export class ErrorDetailDto {
  @ApiProperty({ type: String, example: 'FILE_NOT_FOUND' }) code!: string;
  @ApiProperty({ type: String }) message!: string;
}

export class ErrorDto {
  @ApiProperty({ type: ErrorDetailDto }) error!: ErrorDetailDto;
}

export class FileDto {
  @ApiProperty({ type: String, format: 'uuid' }) id!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ enum: FILE_TYPES }) type!: string;
  @ApiProperty({ enum: ['path', 'upload', 'saved_text'] }) origin!: string;
  @ApiProperty({ type: String, nullable: true }) source_path!: string | null;
  @ApiProperty({ type: Number }) size_bytes!: number;
  @ApiProperty({ enum: FILE_STATUSES }) status!: string;
  @ApiProperty({ type: ProgressDto, nullable: true }) progress!: ProgressDto | null;
  @ApiProperty({ type: ErrorDetailDto, nullable: true, description: 'Set when status is "failed"' })
  error!: ErrorDetailDto | null;
  @ApiProperty({ type: [String] }) warnings!: string[];
  @ApiProperty({ type: String, format: 'date-time' }) created_at!: string;
  @ApiProperty({ type: String, format: 'date-time' }) updated_at!: string;
}

export class AddedDto {
  @ApiProperty({ enum: ['added', 'updated', 'already_exists'] }) result!: string;
  @ApiProperty({ type: FileDto }) file!: FileDto;
}

export class FileListDto {
  @ApiProperty({ type: [FileDto] }) files!: FileDto[];
  @ApiProperty({ type: Number }) total!: number;
  @ApiProperty({ type: Number }) page!: number;
  @ApiProperty({ type: Number, nullable: true }) next_page!: number | null;
}

export class LocationDto {
  @ApiProperty({ enum: ['lines', 'page', 'slide', 'sheet', 'section'] }) kind!: string;
  @ApiProperty({ type: String, description: 'Ready to show', example: 'page 3' }) label!: string;
  @ApiProperty({ type: Number, required: false }) from_line?: number;
  @ApiProperty({ type: Number, required: false }) to_line?: number;
  @ApiProperty({ type: Number, required: false }) page?: number;
  @ApiProperty({ type: Number, required: false }) slide?: number;
  @ApiProperty({ type: String, required: false }) sheet?: string;
  @ApiProperty({ type: Number, required: false }) from_row?: number;
  @ApiProperty({ type: Number, required: false }) to_row?: number;
  @ApiProperty({ type: [String], required: false }) headings?: string[];
  @ApiProperty({ type: Number, required: false }) from_paragraph?: number;
  @ApiProperty({ type: Number, required: false }) to_paragraph?: number;
}

export class ContentDto {
  @ApiProperty({ type: String }) file_id!: string;
  @ApiProperty({ type: String }) file_name!: string;
  @ApiProperty({ type: Number, description: 'Page of this result, not of the document' }) page!: number;
  @ApiProperty({ type: Number }) total_pages!: number;
  @ApiProperty({ type: Number, nullable: true }) next_page!: number | null;
  @ApiProperty({ type: LocationDto }) from!: LocationDto;
  @ApiProperty({ type: LocationDto }) to!: LocationDto;
  @ApiProperty({ type: String }) text!: string;
}

export class DeletedDto {
  @ApiProperty({ type: Boolean }) deleted!: boolean;
  @ApiProperty({ type: String }) file_id!: string;
  @ApiProperty({ type: String }) file_name!: string;
}

// The formats of the UI, from barbot/src/api/types.ts.

export class ReplacementDto {
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ enum: ['processing', 'failed'] }) status!: string;
  @ApiProperty({ enum: ['password_protected', 'unreadable', 'internal'], nullable: true }) error!:
    string | null;
}

export class CollectionDto {
  @ApiProperty({ type: String, format: 'uuid' }) id!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String }) description!: string;
  @ApiProperty({ type: [String] }) documentIds!: string[];
  @ApiProperty({ type: String, format: 'date-time' }) createdAt!: string;
}

export class SourceLocationDto {
  @ApiProperty({ enum: ['page', 'slide', 'sheet', 'section'] }) kind!: string;
  @ApiProperty({ type: String, description: 'Page or slide number, sheet name, or heading path' })
  value!: string;
}

export class WarningDto {
  @ApiProperty({
    enum: ['unread_pictures', 'no_text', 'formulas_left_out', 'encoding_guessed', 'other'],
  })
  code!: string;
  @ApiProperty({ type: String, description: 'In English' }) message!: string;
  @ApiProperty({ type: Number, description: 'How many pictures, pages or formulas' }) count!: number;
  @ApiProperty({ type: [SourceLocationDto] }) locations!: SourceLocationDto[];
}

export class DocumentDto {
  @ApiProperty({ type: String, format: 'uuid' }) id!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ enum: ['pdf', 'docx', 'pptx', 'xlsx', 'md', 'txt', 'code'] }) type!: string;
  @ApiProperty({ type: Number }) sizeBytes!: number;
  @ApiProperty({ enum: FILE_STATUSES }) status!: string;
  @ApiProperty({ enum: ['password_protected', 'unreadable', 'internal'], nullable: true }) error!:
    string | null;
  @ApiProperty({ type: String, format: 'date-time' }) uploadedAt!: string;
  @ApiProperty({ type: Number, description: 'The version in use, from 1' }) version!: number;
  @ApiProperty({ type: String, format: 'date-time' }) versionUploadedAt!: string;
  @ApiProperty({ type: ReplacementDto, nullable: true }) replacement!: ReplacementDto | null;
  @ApiProperty({ type: [WarningDto] }) warnings!: WarningDto[];
}

export class RejectedDto {
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ enum: ['unsupported_type', 'too_large'] }) reason!: string;
}

export class UploadResultDto {
  @ApiProperty({ type: [DocumentDto] }) accepted!: DocumentDto[];
  @ApiProperty({ type: [RejectedDto] }) rejected!: RejectedDto[];
}

export class PassageDto {
  @ApiProperty({ type: SourceLocationDto }) location!: SourceLocationDto;
  @ApiProperty({ type: String }) text!: string;
}

export class SearchHitDto extends PassageDto {
  @ApiProperty({ type: String }) documentId!: string;
  @ApiProperty({ type: String }) documentName!: string;
  @ApiProperty({ type: Number, description: '0 to 1. Only orders the results. Not a confidence.' })
  score!: number;
}

export class StorageDto {
  @ApiProperty({ type: Number }) usedBytes!: number;
  @ApiProperty({ type: Number, description: 'Used by the library, plus free space on its disk' })
  totalBytes!: number;
}

export class FeedbackSourceDto {
  @ApiProperty({ type: String }) documentId!: string;
  @ApiProperty({ type: String }) documentName!: string;
  @ApiProperty({ type: SourceLocationDto }) location!: SourceLocationDto;
}

export class FeedbackDto {
  @ApiProperty({ enum: ['up', 'down'] }) rating!: string;
  @ApiProperty({ enum: REASONS, nullable: true, description: 'Only for "down"' }) reason!: string | null;
  @ApiProperty({ type: String, description: 'May be empty' }) comment!: string;
  @ApiProperty({ type: String }) question!: string;
  @ApiProperty({ type: String }) answer!: string;
  @ApiProperty({ type: [FeedbackSourceDto] }) sources!: FeedbackSourceDto[];
  @ApiProperty({ type: String, nullable: true }) model!: string | null;
}

export class SavedFeedbackDto extends FeedbackDto {
  @ApiProperty({ type: String, format: 'uuid' }) id!: string;
  @ApiProperty({ type: String, format: 'date-time' }) savedAt!: string;
}

export class MeDto {
  @ApiProperty({ type: String }) id!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String, nullable: true }) email!: string | null;
  @ApiProperty({ type: Boolean, description: 'False when there is no login system' }) canLogOut!: boolean;
}
