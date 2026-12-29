import { createMcpHandler } from '@modelcontextprotocol/server';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { ErrorFilter } from './api/error.filter.ts';
import { checkHostAndOrigin, requireLogin } from './api/security.ts';
import { AppModule, type AppOptions } from './app.module.ts';
import { Library, MAX_SAVED_TEXT_BYTES } from './library/library.ts';
import { StderrLogger } from './logger.ts';
import { createLoginCheck, type Access } from './login.ts';
import { createMcpServer } from './mcp/tools.ts';

// JSON can write one byte of text as six ("\u0001"), so leave room for the largest save_text.
const MAX_MCP_REQUEST_BYTES = MAX_SAVED_TEXT_BYTES * 7;

/** Serves the API and MCP from one process, so both see the same files. */
export async function createHttpApp(
  options: AppOptions & { access: Access },
): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.register(options), {
    logger: new StderrLogger(),
    bodyParser: false, // json-body.ts reads the few JSON bodies of the API, and MCP reads its own
    abortOnError: false,
  });
  app.disable('x-powered-by');
  app.enableCors({ origin: options.config.allowedOrigins, exposedHeaders: ['mcp-session-id'] });
  app.use(checkHostAndOrigin(options.config.allowedOrigins, options.config.allowedHosts));
  app.use(['/api', '/mcp'], requireLogin(createLoginCheck(options.access)));

  const logger = new Logger('Mcp');
  const logError = (message: string, error: unknown) =>
    logger.error(message, error instanceof Error ? error.stack : String(error));
  const handler = createMcpHandler(() => createMcpServer(app.get(Library), logError), {
    maxRequestBodySize: MAX_MCP_REQUEST_BYTES,
    onerror: (error) => logError('MCP request failed', error),
  });
  const mcp = toNodeHandler(handler, { maxRequestBodySize: MAX_MCP_REQUEST_BYTES });
  app.use('/mcp', (request: Request, response: Response) => void mcp(request, response));

  app.useGlobalFilters(new ErrorFilter());
  const description = new DocumentBuilder()
    .setTitle('File library API')
    .setVersion('0.1.0')
    .addBearerAuth()
    .build();
  SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, description));
  app.enableShutdownHooks();
  return app;
}
