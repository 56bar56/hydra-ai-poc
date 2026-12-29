# How well the demo documents are read

The 10 documents of [docker/demo/documents.json](../../docker/demo/documents.json), checked on 2026-12-29. This is ticket 13 and [issue #39](https://github.com/56bar56/hydra-ai-poc/issues/39). The links and licences are in the list.

**Not done yet:** a person has to compare samples with the original pages, and the time to `ready` has to be measured.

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
