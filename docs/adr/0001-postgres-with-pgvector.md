# Use PostgreSQL with pgvector for the library

The library's text, vectors and document details live in one PostgreSQL database with pgvector, in the POC and in the later product. The MCP server's docs recommended SQLite for one user on one computer, but the product is meant for about 30 users, 1,000 or more documents (some with thousands of pages) and, later, permissions per collection. Moving databases after that would cost more than running one extra container now.

## Considered options

- **SQLite with FTS5 and sqlite-vec**: no server to run, but it allows one writer at a time, and sqlite-vec compares every vector on each search.
- **Qdrant**: strong at very large vector search, but document details would need a second database kept in step with it.
- **Elasticsearch or OpenSearch**: the strongest keyword search, but a heavy extra system. Reconsider if Hebrew keyword search in PostgreSQL is not good enough.

## Consequences

- Hebrew partial-word search with `pg_trgm` works: `נוהל` finds `והנוהל`. The index is on a list of the library's different words, so two-letter words, which it cannot help with, need only that list read and not every text.
- One MCP server process owns a library at a time. HTTP and stdio mode do not share a library at the same time.
