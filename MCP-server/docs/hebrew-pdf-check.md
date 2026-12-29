# How well the demo documents are read

The 10 documents of [docker/demo/documents.json](../../docker/demo/documents.json), checked on 2026-12-29. This is ticket 13 and [issue #39](https://github.com/56bar56/hydra-ai-poc/issues/39). The links and licences are in the list.

**Not done yet:** a person has to compare samples with the original pages.

| Document | Type | Length | Language | Topic | A person compared |
|---|---|---|---|---|---|
| AI and the labour market, Taub Center | PDF | 47 pages | Hebrew | Government | |
| Housing defects index 2026 | PDF | 47 pages | Hebrew, 2 pages in English | Engineering | |
| Air Navigation Law | PDF | 88 pages | Hebrew | Engineering | |
| Natural Gas Market Law | PDF | 33 pages | Hebrew | Engineering | |
| Construction in 2025, CBS | PDF | 11 pages | Hebrew | Government | |
| A Picture of the Nation 2025, Taub Center | PDF | 117 pages | Hebrew | Government | |
| Knesset protocol on building control | Word | 22 pages | Hebrew | Engineering | |
| Psychology practicum paper | Word | 24 pages | Hebrew | Coursework | |
| Introduction to engineering ethics | PowerPoint | 15 slides | English | Coursework | |
| Energy use and economic growth | Excel | 1 sheet, 63 rows | English | Engineering | |

The PDFs have 343 pages. Two have 50 pages or more. The plan asked for three, and two others have 47.

**Licences:** laws have no copyright (section 6 of the Israeli copyright law). The section also names "דברי הכנסת". We read this as including the protocols of committees, but the law does not say so in these words.

## How long they take

Measured on 2026-12-29 with `docker/check-demo.sh --real`, on a Mac with Docker on 4 processors and no graphics card. All 10 became ready, in 24 minutes together.

The app works on several documents at once, and they take turns with the embedding model. So this is the time of each document's own turns, and not the time that a person waits when all are uploaded together.

| Document | Characters | Own time | For 50 pages at this rate |
|---|---|---|---|
| AI and the labour market | 72,978 | 2 min 31 s | 2 min 41 s |
| Housing defects index 2026 | 74,352 | 2 min 22 s | 2 min 31 s |
| Air Navigation Law | 193,944 | 6 min 4 s | 3 min 27 s |
| Natural Gas Market Law | 71,173 | 2 min 15 s | 3 min 25 s |
| Construction in 2025 | 8,582 | 15 s | 1 min 8 s |
| A Picture of the Nation 2025 | 118,303 | 3 min 20 s | 1 min 25 s |
| Knesset protocol | 138,074 | 4 min 57 s | |
| Psychology practicum paper | 56,497 | 1 min 52 s | |
| Introduction to engineering ethics | 6,146 | 9 s | |
| Energy use and economic growth | 2,910 | 8 s | |

**The target of 2 minutes for a 50-page PDF is missed by 4 of the 6 PDFs.** It depends on the amount of text: 1,800 characters take 3 to 4 seconds, so 2 minutes are enough for about 60,000 characters. Reading the text out of a PDF takes less than a second. The rest is the embedding model.

## Problems that were found and fixed

The text was compared with the pages and with the output of `pdftotext`. The tests are in `test/documents.test.ts`.

- Old text under a white box was mixed into the page. In the Air Navigation Law this broke every second page.
- A footnote number became part of the year before it: 1968 with footnote 27 was `271968`.
- Brackets were the wrong way round, also around English and years.
- In a Hebrew table, `-7.1` was read as `7.1-` and `-0.67***` as `***0.67-`.
- A row with only numbers was read from the left and the Hebrew rows from the right, so values and years did not match.

A document that was uploaded before this keeps its old text. Delete it and upload it again.

## Problems that are left

Do not use these parts for test questions.

- **A Picture of the Nation:** the sideways labels of charts are jumbled, on about 13 pages. Titles and sentences are right.
- **Natural Gas Market Law:** its text comes from a scan. A few letters are wrong, notes from the margin are joined to lines, and 3 footnote numbers are part of a year (pages 2 and 29).
- **Housing defects index:** some quotes in italics have no spaces between the words.
- **Knesset protocol:** the file has internal tags, such as `<< נושא >>`, and they are in the text.
- **Charts:** the numbers along an axis can be in the opposite order.
- **Lines with only numbers on a Hebrew page:** they are read from the right, so `03 1234567` or `1 234 567` with spaces comes out in the opposite order. None was seen in these documents.
- **No text:** pages 86 and 87 of the Air Navigation Law, page 33 of the Natural Gas Market Law, and 6 pages of A Picture of the Nation.
