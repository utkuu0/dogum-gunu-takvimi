import { IsNotEmpty, IsString } from 'class-validator';

export class AuthorizePhotosDto {
  @IsString()
  @IsNotEmpty()
  serverAuthCode!: string;
}
