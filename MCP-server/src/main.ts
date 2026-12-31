import 'reflect-metadata';
import { loadAccess, loadConfig, loadDatabaseUrl } from './config.ts';
import { ConfigError } from './library/errors.ts';

try {
  const config = loadConfig();
  const databaseUrl = config.store === 'postgres' ? loadDatabaseUrl() : undefined;
  if (process.argv.includes('--stdio')) {
    const { startStdio } = await import('./stdio.ts');
    await startStdio({ config, databaseUrl });
  } else {
    const access = loadAccess(config);
    const { createHttpApp } = await import('./http.ts');
    const app = await createHttpApp({ config, databaseUrl, access });
    await app.listen(config.port, config.host).catch(async (error: NodeJS.ErrnoException) => {
      await app.close();
      if (error.code !== 'EADDRINUSE') throw error;
      throw new ConfigError(
        `Port ${config.port} is used by another program. Set another "port" in library.config.json.`,
      );
    });
    process.stderr.write(`Ready. API docs: ${await app.getUrl()}/docs  MCP: ${await app.getUrl()}/mcp\n`);
  }
} catch (error) {
  const isSetupProblem = error instanceof ConfigError;
  process.stderr.write(`${isSetupProblem ? error.message : (error as Error).stack}\n`);
  process.exit(1);
}
