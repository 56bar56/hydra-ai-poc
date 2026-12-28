# Database recommendation

> **Replaced on 2026-12-28.** We use PostgreSQL with pgvector, not SQLite. See [ADR 1](../../docs/adr/0001-postgres-with-pgvector.md). The SQLite advice below is kept as background only.

For the DB worker. Written on 2026-12-27.

## Recommendation

**Use SQLite, written in TypeScript in this repo**, with these packages:

| Part | Choice |
|---|---|
| Database | SQLite through `better-sqlite3` |
| Search by words | FTS5 with the `trigram` tokenizer, built into SQLite |
| Search by meaning | `sqlite-vec`, with cosine distance |

The code implements one interface, `LibraryStore`. Start with [store-guide.md](store-guide.md).

## Why

- **It fits how the library is used.** There is one user and one library per computer. SQLite is a single file inside our program, so nobody has to install or run a database server.
- **Everything changes together.** File details, text, words and vectors are in one file, so one transaction can replace or delete all of them. A separate vector database would have to be kept in step by hand.
- **Parts of Hebrew words work.** The trigram tokenizer finds `נוהל` inside `והנוהל` without knowing Hebrew grammar.
- **It is fast enough.** See the test below.

### What we tested

On one of our Windows 11 laptops, with Node 24, SQLite 3.54.1 and `sqlite-vec` 0.1.9:

| Test | Result |
|---|---|
| `נוהל` finds `והנוהל החדש` | Yes |
| Two-letter search with the trigram index | Finds nothing. `LIKE` does find it |
| Find the 40 nearest of 50,000 vectors with 1,024 numbers each | About 130 ms |
| Size on disk for those vectors | About 415 MB |
| Undo a transaction that changed both word and vector tables | Both were restored |

The vectors were made up, so this shows speed, not search quality. 50,000 chunks is very roughly 80 million characters of text.

### Other options

| Option | When it is better |
|---|---|
| Postgres with `pgvector` and `pg_trgm` | Many users share one library on a server. **Move to this if that becomes the plan.** For one local user, it only adds a server to install and run |
| Qdrant, Chroma or another vector database | Millions of vectors. We would still need a second database for file details |

Only the store changes in such a move. The API, the MCP tools and the harness stay the same.

## Suggested tables

| Table | Holds | Notes |
|---|---|---|
| `files` | One row per file | Index `sha256`, but **not** as unique. Index `source_path` |
| `sections` | Full text in order, with locations as JSON | Used by `read_file` |
| `chunks` | Text, search text, position and location | Whole-number primary key, plus the UUID |
| `chunk_words` | FTS5 table over the search text | Same row number as `chunks` |
| `chunk_vectors` | `vec0` table, `float[1024]`, cosine | Same row number as `chunks` |
| `settings` | Schema version and embedding model | See below |

## Good practice

1. **Use one transaction** for replacing or deleting a file, across all tables. Foreign keys do not reach the FTS5 and `vec0` tables, so delete those rows yourself.
2. **Turn on** `journal_mode = WAL`, `foreign_keys = ON` and a `busy_timeout`. The HTTP server and the stdio server may open the same file.
3. **Never build SQL from text.** Use parameters. Also put each search term in double quotes for FTS5, and double any quote inside it, because FTS5 has its own query language.
4. **Use `LIKE` for terms shorter than three letters**, and escape `%`, `_` and the escape character.
5. **Rank exact words first.** Trigram ranking does not know where words begin and end. Fetch more matches than needed, then sort them in TypeScript, as `memory-store.ts` does.
6. **Filter by status inside the vector search**, not after it. Otherwise files that are not ready can push out good results. `vec0` supports metadata columns for this.
7. **Save the embedding model's name** and refuse to mix models. Vectors from different models cannot be compared.
8. **Number the schema versions** from the first day, and update old files step by step when the server starts.
9. **Keep the database out of git** and away from folders synced by OneDrive or Dropbox, which can damage it.

## Risks

- **`sqlite-vec` is not yet at version 1.0.** Pin its exact version. Also keep each vector as plain bytes in `chunks` if the extra disk space is acceptable, so the vector table can be rebuilt.
- **Every vector search compares all vectors**, so time grows with the library. If it passes a few hundred thousand chunks, measure again and consider Postgres.
- **`better-sqlite3` blocks the program while a query runs.** At today's speed that is fine. If it becomes noticeable, move it to a worker thread.

## Done when

- `pnpm test` passes with `sqlite` added to `STORES`.
- Data is still there after closing and opening a database file again.
- Searching 50,000 chunks takes less than 300 ms on a normal laptop.
