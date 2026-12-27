import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule, type AppOptions } from './app.module.ts';
import { Library } from './library/library.ts';
import { StderrLogger } from './logger.ts';
import { createMcpServer } from './mcp/tools.ts';

/** Serves MCP to the program that started this one. Opens no port. */
export async function startStdio(options: AppOptions): Promise<void> {
  // stdout belongs to MCP. Send anything a package prints there to stderr.
  const toStderr = console.error.bind(console); // eslint-disable-line no-console
  Object.assign(console, { log: toStderr, info: toStderr, debug: toStderr });

  const app = await NestFactory.createApplicationContext(AppModule.register(options), {
    logger: new StderrLogger(),
    abortOnError: false,
  });
  app.enableShutdownHooks();
  const logger = new Logger('Mcp');
  const library = app.get(Library);
  serveStdio(() => createMcpServer(library, (message, error) => logger.error(message, String(error))));
  process.stdin.once('close', () => void app.close());
}
