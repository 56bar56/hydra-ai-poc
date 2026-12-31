# Coding standards

Read this when you review a change. It has only what lint, types and tests cannot check.

- **Save first, then stop or delete.** Any save can fail, because the connection to PostgreSQL can break after the check that it works. So a change saves its result before it stops a job, removes a file or gives up anything else that it cannot get back. For each save in the diff, ask what is left when it fails.
- **Force a race in a test.** A test about a lost connection or another race makes the bad moment happen every time, like `takeOverAfterCheck` in `MCP-server/test/lost-library.test.ts`. A test that only sometimes hits it passes with the bug in place.
- **A result says exactly what was checked.** Compare each claim in a doc with its evidence: how many, which ones, and who looked.
