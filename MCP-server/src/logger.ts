import { ConsoleLogger, type LogLevel } from '@nestjs/common';

/** Writes every level to stderr. In stdio mode stdout belongs to MCP, and Nest logs there by default. */
export class StderrLogger extends ConsoleLogger {
  protected override printMessages(
    messages: unknown[],
    context?: string,
    logLevel?: LogLevel,
    _stream?: 'stdout' | 'stderr',
    ...rest: unknown[]
  ): void {
    super.printMessages(messages, context, logLevel, 'stderr', ...(rest as []));
  }
}
