import { ApiProperty } from '@nestjs/swagger';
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

export class SearchHitDto {
  @ApiProperty({ type: String }) file_id!: string;
  @ApiProperty({ type: String }) file_name!: string;
  @ApiProperty({ type: LocationDto }) location!: LocationDto;
  @ApiProperty({ type: Number, description: 'Only orders the results. Not a confidence.' }) score!: number;
  @ApiProperty({ type: String }) text!: string;
}

export class SearchDto {
  @ApiProperty({ type: [SearchHitDto] }) results!: SearchHitDto[];
}

export class DeletedDto {
  @ApiProperty({ type: Boolean }) deleted!: boolean;
  @ApiProperty({ type: String }) file_id!: string;
  @ApiProperty({ type: String }) file_name!: string;
}
