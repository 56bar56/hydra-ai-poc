import { Controller, Get, HttpCode, Inject, Logger, Post, Req, Res } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiDefaultResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { bearerToken, endLogin, type Access, type LoginSettings, type Person } from '../login.ts';
import { ErrorDto, MeDto } from './dto.ts';

export const ACCESS = Symbol('ACCESS');

/** The person who is logged in, for the UI in barbot/. */
@ApiTags('login (UI)')
@ApiBearerAuth()
@ApiDefaultResponse({ type: ErrorDto, description: 'Any error' })
@Controller('api')
export class MeController {
  readonly #login: LoginSettings | null;
  readonly #logger = new Logger('Login');

  constructor(@Inject(ACCESS) access: Access | null) {
    this.#login = access && 'login' in access ? access.login : null;
  }

  @Get('me')
  @ApiOperation({ summary: 'Who is logged in' })
  @ApiOkResponse({ type: MeDto })
  me(@Res({ passthrough: true }) response: Response) {
    const { id, name, email } = response.locals.person as Person;
    response.setHeader('Cache-Control', 'no-store'); // another person may use this browser next
    return { id, name, email, canLogOut: this.#login !== null };
  }

  @Post('logout')
  @HttpCode(204)
  @ApiOperation({ summary: 'End the login in the login system. The login proxy ends its own part.' })
  @ApiNoContentResponse()
  async logout(@Req() request: Request): Promise<void> {
    if (!this.#login?.logoutUrl) return;
    try {
      await endLogin(this.#login.logoutUrl, bearerToken(request.headers.authorization)!);
    } catch (error) {
      this.#logger.error(`Could not end a login: ${(error as Error).message}`);
      throw error;
    }
  }
}
