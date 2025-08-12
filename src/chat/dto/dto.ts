import { IsString, MinLength, IsOptional } from 'class-validator';
export class ChatRequestDto {
  @IsString() @MinLength(1) message!: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  sessionId?: string;
}
