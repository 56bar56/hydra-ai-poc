# Original spec and design

The product spec and design files that Knowledge AI started from, dated 22 December 2026. They are kept as a reference and are not updated.

**Where they differ from the [project guide](../../PROJECT_GUIDE.md), follow the guide.** The main differences:

| Topic | Original spec | Project guide |
|---|---|---|
| Hosting | Public cloud (Render, Supabase) | Closed network, started with Docker Compose |
| Chat model | Claude through the Claude API | Any OpenAI-compatible server, chosen in a config file |
| Backend | Python with FastAPI | NestJS for the MCP server |
| Login | Email link | The organisation's login system, see [ADR 2](../adr/0002-organisation-login.md) |
| File types | PDF, DOCX, PPTX, XLSX, TXT, MD | The same, without TXT |

## What's here

| Path | What it is |
|---|---|
| [spec.md](spec.md) | **Read this one.** The full spec in Hebrew, converted from the Word file. Requirements are numbered F-01 to F-22, each with its phase |
| [files/](files/) | The Word file it was converted from, and the PDF |
| [design-slides/](design-slides/) | The design in 26 slides, in English. Open `all-slides.html` in a browser, or read one screen at a time in `source-slides/` |
| [prototype/](prototype/) | A clickable prototype in Hebrew. Open `project/Knowledge AI.dc.html` in a browser. It needs internet access, because it loads React and fonts from the web |

The slides are in English and left to right. For language and direction, the prototype is the one that matches the spec.
