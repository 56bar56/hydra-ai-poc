# Search benchmark

How fast the PostgreSQL store searches as the library grows. The target is **under 300 ms for the database part of a search with 200,000 chunks**. Making the vector for the question is not included.

**The target is not met.** At 200,000 chunks, a search takes 735 ms in the median and 2.4 seconds at the 95th percentile. With a two-letter word it takes 2.9 and 5.8 seconds.

## Run it

PostgreSQL must be running: `docker compose up -d --wait postgres`

| Command | What it does |
| --- | --- |
| `pnpm bench` | 1,000 and 5,000 chunks, in under a minute |
| `pnpm bench --full` | Up to 200,000 chunks, in about 15 minutes. Needs several GB of free disk space |
| `pnpm bench --sizes 1000,20000` | Other sizes, in multiples of 1,000 |
| `pnpm bench --compare bench/baseline.json bench/results/NEW.json` | Shows what changed between two results |

Every result is saved in `bench/results/`, which is not in Git. To compare a change, run the benchmark before and after it on the same computer. Close other heavy programs and keep the computer awake: on a Mac, keep it open and plugged in, and start the command with `caffeinate -i`. If the computer sleeps, the benchmark stops without a result.

The benchmark makes its own database and deletes it at the end, so it cannot touch a library. Ctrl+C deletes it too. Only after a crash or `kill -9` can a database whose name starts with `bench_` stay behind. Like the tests, it uses the PostgreSQL server in `TEST_DATABASE_URL` if that is set.

## What it measures

- **The data** is generated and the same every time: Hebrew and English text in chunks of the usual length, with some words much more common than others, and vectors grouped by topic. It measures speed only. Check the quality of answers with `pnpm test:ollama`, before and after any change to search.
- **The searches** are the real ones, with 40 results from each, asked one at a time. "Both" is the library's whole search, which runs the two at the same time and combines them.
- **The questions** are 20 of two to five words in Hebrew, English or both, and 10 of one two-letter word. Each is asked three times, after one round that does not count.

Keep these limits in mind:

- With so few questions, the 95th percentile shows the slowest one or two of them, not rare delays.
- Generated English words never contain `HR`, `PR` and the like, but real words do (`pr` in `project`). So real English two-letter words probably take longer than measured here.
- The result has the computer's cores and memory, but not the part that Docker gives to PostgreSQL. Write it down if you change it.

If you change the generated data, raise `DATA_VERSION`. Results of different data cannot be compared.

## First results

Saved in [bench/baseline.json](../bench/baseline.json). PostgreSQL ran in Docker Desktop, which had 4 cores and 8 GB of memory.

- Date: 2026-12-28
- Commit: ff02bcb
- Machine: Apple M2 Pro, 10 cores, 32 GB
- PostgreSQL 18.7 and pgvector 1.0.0, with the default settings

| Chunks  | Search                 | Median (ms) | 95th percentile (ms) | Under 300 ms |
| ------- | ---------------------- | ----------- | -------------------- | ------------ |
| 10,000  | Meaning                | 28          | 29                   | -            |
| 10,000  | Words                  | 28          | 94                   | -            |
| 10,000  | Words, two-letter word | 132         | 266                  | -            |
| 10,000  | Both                   | 31          | 96                   | -            |
| 10,000  | Both, two-letter word  | 133         | 266                  | -            |
| 50,000  | Meaning                | 129         | 134                  | -            |
| 50,000  | Words                  | 162         | 563                  | -            |
| 50,000  | Words, two-letter word | 734         | 1536                 | -            |
| 50,000  | Both                   | 174         | 551                  | -            |
| 50,000  | Both, two-letter word  | 737         | 1528                 | -            |
| 200,000 | Meaning                | 454         | 466                  | no           |
| 200,000 | Words                  | 707         | 2299                 | no           |
| 200,000 | Words, two-letter word | 2887        | 5942                 | no           |
| 200,000 | Both                   | 735         | 2355                 | no           |
| 200,000 | Both, two-letter word  | 2852        | 5784                 | no           |

**We did not add an HNSW index.** It makes only search by meaning faster, and can miss some of the best matches. The two searches run at the same time, so the whole search would still wait for the words. Make word search faster first. That alone is not enough, because search by meaning also misses the target, at 454 ms. So the next step after it is to make exact search faster or add HNSW, and to check what HNSW misses.
