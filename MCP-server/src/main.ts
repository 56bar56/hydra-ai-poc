import 'reflect-metadata';
import { ConfigError, loadConfig, loadToken } from './config.ts';

try {
  const config = loadConfig();
  if (process.argv.includes('--stdio')) {
    const { startStdio } = await import('./stdio.ts');
    await startStdio({ config });
  } else {
    const token = loadToken();
    const { createHttpApp } = await import('./http.ts');
    const app = await createHttpApp({ config, token });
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
