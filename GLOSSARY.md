# Knowledge AI

An assistant that answers questions from an organisation's own documents, with a source for every claim.

## Language

**Document**:
An item in the library that can be read, searched and cited. It keeps its identity when its content is replaced.
_Avoid_: File, library file

**File**:
The `.pdf`, `.docx` or other file on disk that a document is made from.
_Avoid_: Document, when you mean the file on disk

## Where "file" still means document

Existing names stay as they are. Read "file" as **document** in:

- The MCP tools, such as `search_files`, `read_file` and `list_files`
- The `/api/files` routes (`/api/documents` already uses the right word)
- The MCP server's code, error codes and docs, such as `FileRecord`, `file_id` and `FILE_NOT_FOUND`

New docs, issues and tickets use **document**.
