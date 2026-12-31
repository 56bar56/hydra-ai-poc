# Search benchmark

How fast the PostgreSQL store searches as the library grows. The target is **under 300 ms for the database part of a search with 200,000 chunks**. Making the vector for the question is not included.

**The target is not met yet, but word search now meets it.** At 200,000 chunks, a whole search takes 425 ms in the median and 438 ms at the 95th percentile. Nearly all of that is search by meaning. Word search alone takes 30 and 75 ms, or 56 and 272 ms with a two-letter word.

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

## Results

The newest are saved in [bench/baseline.json](../bench/baseline.json). PostgreSQL ran in Docker Desktop, which had 4 cores and 8 GB of memory. Both runs were on the same computer on the same evening.

- Date: 2026-12-28
- Commits: before 93e9f64, after c6561ff
- Machine: Apple M2 Pro, 10 cores, 32 GB
- PostgreSQL 18.7 and pgvector 1.0.0, with the default settings

| Chunks  | Search                 | Median (ms)       | 95th percentile (ms) |
| ------- | ---------------------- | ----------------- | -------------------- |
| 10,000  | Meaning                | 31 → 28 (-8%)     | 32 → 29 (-10%)       |
| 10,000  | Words                  | 29 → 3.5 (-88%)   | 95 → 5.6 (-94%)      |
| 10,000  | Words, two-letter word | 131 → 10 (-92%)   | 266 → 21 (-92%)      |
| 10,000  | Both                   | 32 → 29 (-9%)     | 97 → 30 (-69%)       |
| 10,000  | Both, two-letter word  | 142 → 29 (-80%)   | 267 → 29 (-89%)      |
| 50,000  | Meaning                | 129 → 118 (-9%)   | 132 → 127 (-4%)      |
| 50,000  | Words                  | 162 → 8.5 (-95%)  | 570 → 19 (-97%)      |
| 50,000  | Words, two-letter word | 736 → 21 (-97%)   | 1516 → 67 (-96%)     |
| 50,000  | Both                   | 183 → 120 (-34%)  | 627 → 124 (-80%)     |
| 50,000  | Both, two-letter word  | 757 → 124 (-84%)  | 1544 → 131 (-92%)    |
| 200,000 | Meaning                | 463 → 416 (-10%)  | 476 → 424 (-11%)     |
| 200,000 | Words                  | 722 → 30 (-96%)   | 2377 → 75 (-97%)     |
| 200,000 | Words, two-letter word | 3104 → 56 (-98%)  | 6420 → 272 (-96%)    |
| 200,000 | Both                   | 747 → 425 (-43%)  | 2362 → 438 (-81%)    |
| 200,000 | Both, two-letter word  | 3094 → 432 (-86%) | 6202 → 450 (-93%)    |

At 200,000 chunks, under 300 ms at the 95th percentile: words yes, words with a two-letter word yes, meaning no, both no.

## Why word search was slow, and what changed

`EXPLAIN (ANALYZE, BUFFERS)` showed that finding the chunks through the trigram index took only 1 to 3 ms per term. The time went to reading what was found:

- **Counting.** To rank a chunk, the query unpacked its list of words and compared each one, about 25 µs per chunk. A term in 10,000 chunks cost almost half a second.
- **Checking.** The trigram index gives candidates, so PostgreSQL also unpacked the text of each one.
- **Two-letter words.** The index needs three letters, so PostgreSQL unpacked and read all 200,000 texts, on one core.

Now the table `words` lists every different word once, and an index on `chunk_words` says which chunks have it. A search finds the words that contain the term, looks each one up, and counts the hits. It reads the text of only the 40 results. The new tables replace the trigram index on the text, which was 2 GB at this size, and the whole database became smaller.

- **The hits are the same.** `test/word-search.test.ts` compares PostgreSQL with the memory store, which counts every word. We also compared 63 searches at 200,000 chunks with the old query. All found the same passages. In 4 of them, chunks with exactly equal counts changed places: rounding used to decide their order, and now the older document and earlier passage come first.
- **The first start after this update is slow**, because it lists the words of the whole library. With 200,000 chunks it took 2 minutes and 20 seconds.
- **Several common two-letter words in one question** can still pass 300 ms. Four of them together took about 650 ms.

## Next step

Search by meaning takes 416 ms and now decides the total. Make exact search faster, or add an HNSW index and check what it misses. We have not added one, because it can miss some of the best matches.
