# Server code for the three features

**Done on 28 December 2026:** the code below is now in `MCP-server/` and `agent/`. This page only explains how it was planned.

For Bar, and for Bar's coding agent. This is complete code for everything in [server-work-for-bar.md](server-work-for-bar.md): collections, document versions and question scope.

**It is a proposal, and it is not in the server yet.** Use all of it, take parts of it, or write your own. The rules in the three descriptions count, not this code.

It was written against the code in `main` of 28 December 2026 and tried in a separate copy:

- Lint, format, type check and all tests passed in both packages, including 15 new ones.
- With the real models, a question limited to one document found the answer, the same question limited to another document gave "not found", and after replacing the document the answer changed.

Not tested: Docker, a real database, large libraries, and the UI in a browser together with this code.

## Apply it

On a new branch from `main`, in Git Bash, from the root of the repo:

```sh
sed -n '/^```diff/,/^```$/p' docs/server-implementation.md | sed '1d;$d' | tr -d '\r' > ../server.patch
git apply --ignore-whitespace ../server.patch
```

If the code in `main` has changed and it does not apply, give this file to a coding agent and ask it to make the same changes.

Then, in `MCP-server/` and in `agent/`: `pnpm lint`, `pnpm typecheck` and `pnpm test`.

## Traps this code avoids

These cost time to find, so check them if you write your own.

1. **The server does not read JSON bodies.** `http.ts` turns Nest's parser off, because MCP reads its own requests. Without a parser, `request.body` is empty in the collections calls. `json-body.ts` reads the body only where it is needed, and turns broken JSON into `INVALID_INPUT`.
2. **A cancelled job can delete the file of the next one.** Copies are named after their content. If a new version is cancelled while it waits in the queue, and the same file is then uploaded again, both jobs use the same copy, and the old job removes it when its turn comes. The new one then fails. This can already happen today with `add_file`, but cancelling makes it easy. The fix is `isShared` in `#index`, and a test covers it.
3. **An empty list of files means no files.** `if (fileIds?.length)` would search everything.
4. **The word weights in `searchByWords`** must be counted only in the chosen files.
5. **The model must not see or set `file_ids`.** Small models fill in optional fields with invented values. `limitTools` in the agent hides the field and sets it.
6. **`receive` in `upload.ts` also accepts text and code files,** which the UI's upload does not. So the new call checks `UPLOAD_TYPES` too.
7. **Three existing tests list exact values** and need the new ones: the routes in `server.test.ts`, a new document in `documents-api.test.ts`, and the model list in `models.test.ts`.

## Decisions in this code

Change them if you disagree. The UI does not depend on them.

- A document that was added with `add_file` and then replaced by an upload loses its `sourcePath`. A later `add_file` of the same path adds a separate document, and does not overwrite the user's upload.
- A retry keeps the version number and its date.
- `DELETE .../replacement` does nothing when the document itself is still processing or has failed, because there is no older version to go back to.

## Still to do after applying it

- Update `MCP-server/docs/api.md`, `MCP-server/docs/store-guide.md` and `agent/README.md`.
- In `barbot/README.md` and `PROJECT_GUIDE.md`, remove the notes that say the server does not support these features.
- Try it in the UI, as described in [server-work-for-bar.md](server-work-for-bar.md#how-to-check-it).

## The code

```diff
diff --git a/MCP-server/src/api/collections.controller.ts b/MCP-server/src/api/collections.controller.ts
new file mode 100644
index 0000000..c737834
--- /dev/null
+++ b/MCP-server/src/api/collections.controller.ts
@@ -0,0 +1,92 @@
+import { Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Put, Req, Res } from '@nestjs/common';
+import {
+  ApiBearerAuth,
+  ApiBody,
+  ApiCreatedResponse,
+  ApiDefaultResponse,
+  ApiNoContentResponse,
+  ApiOkResponse,
+  ApiOperation,
+  ApiTags,
+} from '@nestjs/swagger';
+import type { Request, Response } from 'express';
+import { z } from 'zod';
+import { Library } from '../library/library.ts';
+import { CollectionDto, ErrorDto } from './dto.ts';
+import { jsonBody } from './json-body.ts';
+import { toCollection } from './ui-format.ts';
+
+const name = z.string().trim().min(1).max(60);
+const description = z.string().trim().max(200);
+const createSchema = z.object({ name, description: description.default('') });
+const updateSchema = z.object({ name: name.optional(), description: description.optional() });
+const membershipSchema = z.object({ collectionIds: z.array(z.string()).max(1000) });
+
+const text = { type: 'string' };
+const detailsBody = { schema: { type: 'object', properties: { name: text, description: text } } };
+const idsBody = { schema: { type: 'object', properties: { collectionIds: { type: 'array', items: text } } } };
+
+/** Collections of documents, for the UI in barbot/. */
+@ApiTags('collections (UI)')
+@ApiBearerAuth()
+@ApiDefaultResponse({ type: ErrorDto, description: 'Any error' })
+@Controller('api')
+export class CollectionsController {
+  readonly #library: Library;
+
+  constructor(@Inject(Library) library: Library) {
+    this.#library = library;
+  }
+
+  @Get('collections')
+  @ApiOperation({ summary: 'All collections, oldest first' })
+  @ApiOkResponse({ type: [CollectionDto] })
+  async list() {
+    return (await this.#library.listCollections()).map(toCollection);
+  }
+
+  @Post('collections')
+  @ApiOperation({ summary: 'Create an empty collection' })
+  @ApiBody(detailsBody)
+  @ApiCreatedResponse({ type: CollectionDto })
+  async create(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
+    return toCollection(
+      await this.#library.createCollection(await jsonBody(createSchema, request, response)),
+    );
+  }
+
+  @Patch('collections/:id')
+  @ApiOperation({ summary: 'Change the name or description' })
+  @ApiBody(detailsBody)
+  @ApiOkResponse({ type: CollectionDto })
+  async update(
+    @Param('id') id: string,
+    @Req() request: Request,
+    @Res({ passthrough: true }) response: Response,
+  ) {
+    const changes = await jsonBody(updateSchema, request, response);
+    return toCollection(await this.#library.updateCollection(id, changes));
+  }
+
+  @Delete('collections/:id')
+  @HttpCode(204)
+  @ApiOperation({ summary: 'Delete a collection. Its documents stay.' })
+  @ApiNoContentResponse()
+  async delete(@Param('id') id: string): Promise<void> {
+    await this.#library.deleteCollection(id);
+  }
+
+  @Put('documents/:id/collections')
+  @HttpCode(204)
+  @ApiOperation({ summary: 'Put a document in exactly these collections' })
+  @ApiBody(idsBody)
+  @ApiNoContentResponse()
+  async assign(
+    @Param('id') id: string,
+    @Req() request: Request,
+    @Res({ passthrough: true }) response: Response,
+  ): Promise<void> {
+    const { collectionIds } = await jsonBody(membershipSchema, request, response);
+    await this.#library.setFileCollections(id, collectionIds);
+  }
+}
diff --git a/MCP-server/src/api/documents.controller.ts b/MCP-server/src/api/documents.controller.ts
index 8f247d0..0ec1e48 100644
--- a/MCP-server/src/api/documents.controller.ts
+++ b/MCP-server/src/api/documents.controller.ts
@@ -1,4 +1,5 @@
 import { createReadStream } from 'node:fs';
+import { rm } from 'node:fs/promises';
 import {
   Controller,
   Delete,
@@ -31,7 +32,7 @@ import { Library, MAX_SEARCH_RESULTS } from '../library/library.ts';
 import type { FileRecord } from '../library/types.ts';
 import { DocumentDto, ErrorDto, PassageDto, SearchHitDto, StorageDto, UploadResultDto } from './dto.ts';
 import { parse } from './files.controller.ts';
-import { toDocument, toPassages, toSearchHit } from './ui-format.ts';
+import { toDocument, toPassages, toSearchHit, UPLOAD_TYPES } from './ui-format.ts';
 import { UploadReceiver, type Rejected } from './upload.ts';

 const LIST_BATCH = 200;
@@ -112,6 +113,39 @@ export class DocumentsController {
     return toDocument(await this.#library.retry(id));
   }

+  @Post('documents/:id/replacement')
+  @HttpCode(202)
+  @ApiOperation({ summary: 'Upload a new version. The old one stays in use until the new one is ready.' })
+  @ApiConsumes('multipart/form-data')
+  @ApiBody({
+    schema: {
+      type: 'object',
+      required: ['file'],
+      properties: { file: { type: 'string', format: 'binary' } },
+    },
+  })
+  @ApiResponse({ status: 202, type: DocumentDto })
+  async replace(
+    @Param('id') id: string,
+    @Req() request: Request,
+    @Res({ passthrough: true }) response: Response,
+  ) {
+    const { path, name } = await this.#uploads.receive(request, response);
+    if (!this.#library.isType(name, UPLOAD_TYPES)) {
+      await rm(path, { force: true });
+      throw new LibraryError('UNSUPPORTED_TYPE', `"${name}" is not a type that can be uploaded here.`);
+    }
+    return toDocument(await this.#library.replaceUpload(id, path, name));
+  }
+
+  @Delete('documents/:id/replacement')
+  @HttpCode(204)
+  @ApiOperation({ summary: 'Stop a new version, or forget one that failed' })
+  @ApiNoContentResponse()
+  async cancelReplacement(@Param('id') id: string): Promise<void> {
+    await this.#library.cancelReplacement(id);
+  }
+
   @Get('documents/:id/content')
   @ApiOperation({ summary: 'Download the original file' })
   @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
diff --git a/MCP-server/src/api/dto.ts b/MCP-server/src/api/dto.ts
index ed42a81..362d313 100644
--- a/MCP-server/src/api/dto.ts
+++ b/MCP-server/src/api/dto.ts
@@ -79,6 +79,21 @@ export class DeletedDto {

 // The formats of the UI, from barbot/src/api/types.ts.

+export class ReplacementDto {
+  @ApiProperty({ type: String }) name!: string;
+  @ApiProperty({ enum: ['processing', 'failed'] }) status!: string;
+  @ApiProperty({ enum: ['password_protected', 'unreadable', 'internal'], nullable: true }) error!:
+    string | null;
+}
+
+export class CollectionDto {
+  @ApiProperty({ type: String, format: 'uuid' }) id!: string;
+  @ApiProperty({ type: String }) name!: string;
+  @ApiProperty({ type: String }) description!: string;
+  @ApiProperty({ type: [String] }) documentIds!: string[];
+  @ApiProperty({ type: String, format: 'date-time' }) createdAt!: string;
+}
+
 export class DocumentDto {
   @ApiProperty({ type: String, format: 'uuid' }) id!: string;
   @ApiProperty({ type: String }) name!: string;
@@ -88,6 +103,9 @@ export class DocumentDto {
   @ApiProperty({ enum: ['password_protected', 'unreadable', 'internal'], nullable: true }) error!:
     string | null;
   @ApiProperty({ type: String, format: 'date-time' }) uploadedAt!: string;
+  @ApiProperty({ type: Number, description: 'The version in use, from 1' }) version!: number;
+  @ApiProperty({ type: String, format: 'date-time' }) versionUploadedAt!: string;
+  @ApiProperty({ type: ReplacementDto, nullable: true }) replacement!: ReplacementDto | null;
 }

 export class RejectedDto {
diff --git a/MCP-server/src/api/error.filter.ts b/MCP-server/src/api/error.filter.ts
index ae541f8..f5d314e 100644
--- a/MCP-server/src/api/error.filter.ts
+++ b/MCP-server/src/api/error.filter.ts
@@ -11,6 +11,9 @@ const STATUS: Record<ErrorCode, number> = {
   PAGE_OUT_OF_RANGE: 400,
   FILE_NOT_READY: 409,
   NAME_EXISTS: 409,
+  SAME_CONTENT: 409,
+  COLLECTION_NOT_FOUND: 404,
+  COLLECTION_EXISTS: 409,
   FILE_TOO_LARGE: 413,
   UNSUPPORTED_TYPE: 415,
   NO_TEXT_FOUND: 422,
diff --git a/MCP-server/src/api/json-body.ts b/MCP-server/src/api/json-body.ts
new file mode 100644
index 0000000..570964c
--- /dev/null
+++ b/MCP-server/src/api/json-body.ts
@@ -0,0 +1,22 @@
+import type { Request, Response } from 'express';
+import express from 'express';
+import type { z } from 'zod';
+import { LibraryError } from '../library/errors.ts';
+import { parse } from './files.controller.ts';
+
+const readJson = express.json({ limit: '1mb' });
+
+/** Reads and checks a JSON body. Nest's own parser is off, because MCP reads its own requests. */
+export async function jsonBody<T extends z.ZodType>(
+  schema: T,
+  request: Request,
+  response: Response,
+): Promise<z.output<T>> {
+  await new Promise<void>((resolve, reject) => {
+    readJson(request, response, (error?: unknown) => {
+      if (error) reject(new LibraryError('INVALID_INPUT', 'The body is not valid JSON or is too large.'));
+      else resolve();
+    });
+  });
+  return parse(schema, request.body);
+}
diff --git a/MCP-server/src/api/ui-format.ts b/MCP-server/src/api/ui-format.ts
index ebc52b6..96d54d2 100644
--- a/MCP-server/src/api/ui-format.ts
+++ b/MCP-server/src/api/ui-format.ts
@@ -1,5 +1,5 @@
 import { MAX_SCORE, type SearchHit } from '../library/library.ts';
-import type { FileRecord, FileType, Location, Section } from '../library/types.ts';
+import type { CollectionRecord, FileRecord, FileType, Location, Section } from '../library/types.ts';

 // The formats the UI expects. They are defined in barbot/src/api/types.ts, and
 // test/documents-api.test.ts checks that both stay the same.
@@ -26,9 +26,20 @@ export function toDocument(file: FileRecord) {
     status: file.status,
     error: file.error && toDocumentError(file.error.code),
     uploadedAt: file.createdAt,
+    version: file.version,
+    versionUploadedAt: file.versionCreatedAt,
+    replacement: file.replacement && {
+      name: file.replacement.name,
+      status: file.replacement.status,
+      error: file.replacement.error && toDocumentError(file.replacement.error.code),
+    },
   };
 }

+export function toCollection({ id, name, description, fileIds, createdAt }: CollectionRecord) {
+  return { id, name, description, documentIds: fileIds, createdAt };
+}
+
 function toDocumentError(code: string): 'password_protected' | 'unreadable' | 'internal' {
   if (code === 'PASSWORD_PROTECTED') return 'password_protected';
   return code === 'EXTRACTION_FAILED' || code === 'NO_TEXT_FOUND' ? 'unreadable' : 'internal';
diff --git a/MCP-server/src/app.module.ts b/MCP-server/src/app.module.ts
index d373eb3..799646a 100644
--- a/MCP-server/src/app.module.ts
+++ b/MCP-server/src/app.module.ts
@@ -1,5 +1,6 @@
 import { rm } from 'node:fs/promises';
 import { Inject, Logger, Module, type DynamicModule, type OnApplicationShutdown } from '@nestjs/common';
+import { CollectionsController } from './api/collections.controller.ts';
 import { DocumentsController } from './api/documents.controller.ts';
 import { FilesController } from './api/files.controller.ts';
 import { MAX_FILE_BYTES, UploadReceiver } from './api/upload.ts';
@@ -31,7 +32,7 @@ export class AppModule implements OnApplicationShutdown {
     const maxFileBytes = Math.floor(config.maxFileSizeMb * 1024 * 1024);
     return {
       module: AppModule,
-      controllers: [DocumentsController, FilesController],
+      controllers: [CollectionsController, DocumentsController, FilesController],
       providers: [
         UploadReceiver,
         { provide: MAX_FILE_BYTES, useValue: maxFileBytes },
diff --git a/MCP-server/src/http.ts b/MCP-server/src/http.ts
index 938836c..d0de4e5 100644
--- a/MCP-server/src/http.ts
+++ b/MCP-server/src/http.ts
@@ -21,7 +21,7 @@ export async function createHttpApp(
 ): Promise<NestExpressApplication> {
   const app = await NestFactory.create<NestExpressApplication>(AppModule.register(options), {
     logger: new StderrLogger(),
-    bodyParser: false, // no API call takes a JSON body, and MCP reads its own
+    bodyParser: false, // json-body.ts reads the few JSON bodies of the API, and MCP reads its own
     abortOnError: false,
   });
   app.disable('x-powered-by');
diff --git a/MCP-server/src/library/errors.ts b/MCP-server/src/library/errors.ts
index 93fef41..8e55dd0 100644
--- a/MCP-server/src/library/errors.ts
+++ b/MCP-server/src/library/errors.ts
@@ -7,6 +7,9 @@ export type ErrorCode =
   | 'PAGE_OUT_OF_RANGE'
   | 'FILE_NOT_READY'
   | 'NAME_EXISTS'
+  | 'SAME_CONTENT'
+  | 'COLLECTION_NOT_FOUND'
+  | 'COLLECTION_EXISTS'
   | 'FILE_TOO_LARGE'
   | 'UNSUPPORTED_TYPE'
   | 'NO_TEXT_FOUND'
diff --git a/MCP-server/src/library/library.ts b/MCP-server/src/library/library.ts
index 4aaacf5..593debd 100644
--- a/MCP-server/src/library/library.ts
+++ b/MCP-server/src/library/library.ts
@@ -11,7 +11,16 @@ import { checkFirstBytes, fileTypeOf } from './file-types.ts';
 import { getPage, type TextPage } from './paging.ts';
 import { copyAllowedFile, resolveAllowedPath, tooLarge } from './path-guard.ts';
 import type { LibraryStore } from './store.ts';
-import type { Chunk, ChunkHit, FileRecord, FileType, Location, Progress, Section } from './types.ts';
+import type {
+  Chunk,
+  ChunkHit,
+  CollectionRecord,
+  FileRecord,
+  FileType,
+  Location,
+  Progress,
+  Section,
+} from './types.ts';

 export const MAX_SAVED_TEXT_BYTES = 1024 * 1024;
 export const MAX_SEARCH_RESULTS = 20;
@@ -104,8 +113,12 @@ export class Library {
     }
   }

-  async listFiles(page: number, pageSize: number): Promise<{ files: FileRecord[]; total: number }> {
-    return this.#store.listFiles((page - 1) * pageSize, pageSize);
+  async listFiles(
+    page: number,
+    pageSize: number,
+    fileIds?: string[],
+  ): Promise<{ files: FileRecord[]; total: number }> {
+    return this.#store.listFiles((page - 1) * pageSize, pageSize, fileIds);
   }

   async getFile(id: string): Promise<FileRecord> {
@@ -203,6 +216,102 @@ export class Library {
     }
   }

+  /** Replaces a file with an upload, under the same ID. Returns before the new version is ready. */
+  async replaceUpload(id: string, incoming: string, originalName: string): Promise<FileRecord> {
+    try {
+      const name = cleanFileName(originalName);
+      const type = fileTypeOf(name, this.#options.codeExtensions);
+      checkFirstBytes(type, await readStart(incoming));
+      const sha256 = await hashFile(incoming);
+      const sizeBytes = (await stat(incoming)).size;
+
+      return await this.#exclusive(async () => {
+        const current = await this.getFile(id);
+        if (current.status === 'ready' && current.sha256 === sha256) {
+          throw new LibraryError('SAME_CONTENT', `This file is identical to "${current.name}".`);
+        }
+        await this.#stopJob(id, 'This file was replaced by a newer version.');
+        const { createdAt } = current;
+        const source = { id, name, type, origin: 'upload' as const, sourcePath: null, createdAt };
+        await this.#start(newRecord({ ...source, sizeBytes, sha256 }), incoming);
+        return this.getFile(id);
+      });
+    } finally {
+      await rm(incoming, { force: true });
+    }
+  }
+
+  /** Stops a new version that is being indexed, or forgets one that failed. */
+  async cancelReplacement(id: string): Promise<void> {
+    await this.#exclusive(async () => {
+      if ((await this.getFile(id)).status !== 'ready') return; // there is no older version to go back to
+      await this.#stopJob(id, 'The new version was cancelled.');
+      await this.#store.updateFile(id, { replacement: null });
+    });
+  }
+
+  async listCollections(): Promise<CollectionRecord[]> {
+    return this.#store.listCollections();
+  }
+
+  async createCollection(details: { name: string; description: string }): Promise<CollectionRecord> {
+    return this.#exclusive(async () => {
+      await this.#checkCollectionName(details.name);
+      const collection = {
+        id: randomUUID(),
+        ...details,
+        fileIds: [],
+        createdAt: new Date().toISOString(),
+      };
+      await this.#store.createCollection(collection);
+      return collection;
+    });
+  }
+
+  async updateCollection(
+    id: string,
+    changes: { name?: string | undefined; description?: string | undefined },
+  ): Promise<CollectionRecord> {
+    return this.#exclusive(async () => {
+      const collection = await this.#getCollection(id);
+      const { name = collection.name, description = collection.description } = changes;
+      await this.#checkCollectionName(name, id);
+      await this.#store.updateCollection(id, { name, description });
+      return { ...collection, name, description };
+    });
+  }
+
+  /** Its files stay in the library. */
+  async deleteCollection(id: string): Promise<void> {
+    await this.#exclusive(async () => {
+      await this.#getCollection(id);
+      await this.#store.deleteCollection(id);
+    });
+  }
+
+  /** Puts a file in exactly these collections. Changes nothing if one of them does not exist. */
+  async setFileCollections(fileId: string, collectionIds: string[]): Promise<void> {
+    await this.#exclusive(async () => {
+      await this.getFile(fileId);
+      for (const id of collectionIds) await this.#getCollection(id);
+      await this.#store.setFileCollections(fileId, collectionIds);
+    });
+  }
+
+  async #getCollection(id: string): Promise<CollectionRecord> {
+    const collection = (await this.#store.listCollections()).find((item) => item.id === id);
+    if (collection) return collection;
+    throw new LibraryError('COLLECTION_NOT_FOUND', `No collection has the ID "${id}".`);
+  }
+
+  async #checkCollectionName(name: string, ownId?: string): Promise<void> {
+    const wanted = name.toLowerCase();
+    const collections = await this.#store.listCollections();
+    if (collections.some((item) => item.id !== ownId && item.name.toLowerCase() === wanted)) {
+      throw new LibraryError('COLLECTION_EXISTS', `There is already a collection named "${name}".`);
+    }
+  }
+
   /** Saves text as a file and waits until it is indexed. */
   async saveText(
     name: string,
@@ -265,17 +374,17 @@ export class Library {
     });
   }

-  /** Searches by meaning and by words, and combines both. */
-  async search(query: string, limit: number): Promise<SearchHit[]> {
+  /** Searches by meaning and by words, and combines both. With `fileIds`, only in those files. */
+  async search(query: string, limit: number, fileIds?: string[]): Promise<SearchHit[]> {
     const cleaned = cleanText(query);
     if (cleaned === '')
       throw new LibraryError('INVALID_INPUT', 'The query is empty. Write what to search for.');
-    if ((await this.#store.listFiles(0, 1)).total === 0) return [];
+    if ((await this.#store.listFiles(0, 1, fileIds)).total === 0) return [];

     const [embedding] = await this.#options.embedder.embed([cleaned]);
     const [byMeaning, byWords] = await Promise.all([
-      this.#store.searchByMeaning(embedding!, CANDIDATES),
-      this.#store.searchByWords(queryTerms(query), CANDIDATES),
+      this.#store.searchByMeaning(embedding!, CANDIDATES, fileIds),
+      this.#store.searchByWords(queryTerms(query), CANDIDATES, fileIds),
     ]);
     return combine([byMeaning, byWords]).slice(0, limit);
   }
@@ -310,7 +419,8 @@ export class Library {
             return { outcome: 'updated', file: (await this.#store.getFile(file.id))!, job: started };
           }
           if (job) await this.#stopJob(samePath.id, 'The original file was changed back.');
-          return { outcome: 'already_exists', file: samePath };
+          if (samePath.replacement) await this.#store.updateFile(samePath.id, { replacement: null });
+          return { outcome: 'already_exists', file: { ...samePath, replacement: null } };
         }

         const sameContent = await this.#store.findByHash(sha256);
@@ -331,14 +441,19 @@ export class Library {
   }

   /** Stores the copy and starts indexing. While a ready file is replaced, its old version stays in use. */
-  async #start(file: FileRecord, incoming: string, onProgress?: ProgressListener): Promise<Job> {
+  async #start(newFile: FileRecord, incoming: string, onProgress?: ProgressListener): Promise<Job> {
+    const existing = await this.#store.getFile(newFile.id);
+    const isReplacement = existing?.status === 'ready';
+    const file = isReplacement ? { ...newFile, version: existing.version + 1 } : newFile;
     const copy = this.#copyPath(file);
     await mkdir(dirname(copy), { recursive: true });
     if (incoming !== copy) await rename(incoming, copy);

-    const existing = await this.#store.getFile(file.id);
     if (!existing) await this.#store.createFile(file);
-    else if (existing.status !== 'ready') await this.#store.updateFile(file.id, file);
+    else if (isReplacement) {
+      const replacement = { name: file.name, status: 'processing' as const, error: null };
+      await this.#store.updateFile(file.id, { replacement });
+    } else await this.#store.updateFile(file.id, file);

     const stop = new AbortController();
     // Listen from the start. A small file can be indexed before the caller gets the job.
@@ -422,13 +537,20 @@ export class Library {
       return ready;
     } catch (error) {
       // Keep the copy of a failed file, so it can be retried. Other copies are of no use.
+      // A newer job may be using a copy with the same content.
+      const newer = this.#jobs.get(file.id);
+      const isShared = newer && newer.stop.signal !== signal && newer.file.sha256 === file.sha256;
       if ((await this.#store.getFile(file.id))?.sha256 === file.sha256) await this.#removeOtherCopies(copy);
-      else await rm(copy, { force: true });
+      else if (!isShared) await rm(copy, { force: true });
       const reason = signal.aborted ? signal.reason : error;
       if (!(reason instanceof LibraryError) || reason.cause) {
         this.#options.logError(`Indexing file ${file.id} failed`, reason);
       }
-      if (!signal.aborted && !(await isReplacement())) {
+      if (!signal.aborted && (await isReplacement())) {
+        await this.#store.updateFile(file.id, {
+          replacement: { name: file.name, status: 'failed', error: describeError(reason) },
+        });
+      } else if (!signal.aborted) {
         await this.#store.updateFile(file.id, {
           status: 'failed',
           progress: null,
@@ -498,6 +620,7 @@ function newRecord(
   source: Pick<FileRecord, 'name' | 'type' | 'origin' | 'sourcePath' | 'sizeBytes' | 'sha256'> & {
     id?: string;
     createdAt?: string;
+    versionCreatedAt?: string;
   },
 ): FileRecord {
   const { name, type, origin, sourcePath, sizeBytes, sha256 } = source;
@@ -514,6 +637,9 @@ function newRecord(
     progress: { stage: 'extracting', percent: 0 },
     error: null,
     warnings: [],
+    version: 1, // #start raises it when a ready file is replaced
+    versionCreatedAt: source.versionCreatedAt ?? now, // a retry is not a new version
+    replacement: null,
     createdAt: source.createdAt ?? now,
     updatedAt: now,
   };
diff --git a/MCP-server/src/library/store.ts b/MCP-server/src/library/store.ts
index 851f2cb..3d2c180 100644
--- a/MCP-server/src/library/store.ts
+++ b/MCP-server/src/library/store.ts
@@ -1,4 +1,4 @@
-import type { ChunkHit, FileContent, FileRecord, Section } from './types.ts';
+import type { ChunkHit, CollectionRecord, FileContent, FileRecord, Section } from './types.ts';

 /** What a database must provide. test/store-contract.ts checks these rules. */
 export interface LibraryStore {
@@ -11,8 +11,12 @@ export interface LibraryStore {
   findByHash(sha256: string): Promise<FileRecord | null>;
   /** Only files with origin 'saved_text'. Ignores upper and lower case. */
   findSavedTextByName(name: string): Promise<FileRecord | null>;
-  /** Newest first. */
-  listFiles(offset: number, limit: number): Promise<{ files: FileRecord[]; total: number }>;
+  /** Newest first. With `fileIds`, only those files are listed and counted. */
+  listFiles(
+    offset: number,
+    limit: number,
+    fileIds?: string[],
+  ): Promise<{ files: FileRecord[]; total: number }>;

   /**
    * Replaces the record and all of the file's content in one step.
@@ -20,13 +24,27 @@ export interface LibraryStore {
    */
   commitContent(file: FileRecord, content: FileContent): Promise<void>;
   getSections(fileId: string): Promise<Section[]>;
-  /** Removes the record, sections and chunks. Returns false if there was no such file. */
+  /** Removes the record, sections and chunks, and takes the file out of its collections. Returns false if there was no such file. */
   deleteFile(id: string): Promise<boolean>;

+  /** Oldest first. */
+  listCollections(): Promise<CollectionRecord[]>;
+  createCollection(collection: CollectionRecord): Promise<void>;
+  /** Does nothing if the collection no longer exists. */
+  updateCollection(
+    id: string,
+    changes: Partial<Pick<CollectionRecord, 'name' | 'description'>>,
+  ): Promise<void>;
+  /** Keeps the files. Returns false if there was no such collection. */
+  deleteCollection(id: string): Promise<boolean>;
+  /** Puts the file in exactly these collections, in one step. */
+  setFileCollections(fileId: string, collectionIds: string[]): Promise<void>;
+
+  // With `fileIds`, both searches look only in those files. An empty list finds nothing.
   /** Cosine similarity, best first, from 'ready' files only. */
-  searchByMeaning(embedding: number[], limit: number): Promise<ChunkHit[]>;
+  searchByMeaning(embedding: number[], limit: number, fileIds?: string[]): Promise<ChunkHit[]>;
   /** Cleaned terms, partial matches allowed, best first, from 'ready' files only. */
-  searchByWords(terms: string[], limit: number): Promise<ChunkHit[]>;
+  searchByWords(terms: string[], limit: number, fileIds?: string[]): Promise<ChunkHit[]>;

   close(): Promise<void>;
 }
diff --git a/MCP-server/src/library/types.ts b/MCP-server/src/library/types.ts
index e77fb07..15ca487 100644
--- a/MCP-server/src/library/types.ts
+++ b/MCP-server/src/library/types.ts
@@ -17,6 +17,25 @@ export interface Progress {

 export const FILE_STATUSES = ['processing', 'ready', 'failed'] as const;

+/** A new version of a ready file. Until it is ready, the old version stays in use. */
+export interface Replacement {
+  /** The name of the new file. */
+  name: string;
+  status: 'processing' | 'failed';
+  error: { code: string; message: string } | null;
+}
+
+export interface CollectionRecord {
+  /** UUID */
+  id: string;
+  /** Unique, ignoring upper and lower case. */
+  name: string;
+  description: string;
+  fileIds: string[];
+  /** ISO 8601, UTC */
+  createdAt: string;
+}
+
 export interface FileRecord {
   /** UUID */
   id: string;
@@ -33,7 +52,12 @@ export interface FileRecord {
   error: { code: string; message: string } | null;
   /** Things the user should know, such as a guessed text encoding. */
   warnings: string[];
-  /** ISO 8601, UTC */
+  /** The version in use, from 1. */
+  version: number;
+  /** When the version in use was added. ISO 8601, UTC */
+  versionCreatedAt: string;
+  replacement: Replacement | null;
+  /** When the first version was added. ISO 8601, UTC */
   createdAt: string;
   updatedAt: string;
 }
diff --git a/MCP-server/src/mcp/tools.ts b/MCP-server/src/mcp/tools.ts
index a404047..ecdcb6e 100644
--- a/MCP-server/src/mcp/tools.ts
+++ b/MCP-server/src/mcp/tools.ts
@@ -54,6 +54,10 @@ const fileId = z
   .min(1)
   .describe('The exact file ID, from list_files or search_files. Names do not work.');
 const pageNumber = z.int().min(1).default(1);
+const onlyIn = z
+  .array(z.string())
+  .optional()
+  .describe('Only use these files. Leave it out for all files. An empty list means no files.');

 export function createMcpServer(
   library: Library,
@@ -118,7 +122,11 @@ export function createMcpServer(
     {
       title: 'List files',
       description: `Lists the files in the library, newest first. ${DATA_NOTE}`,
-      inputSchema: z.object({ page: pageNumber, page_size: z.int().min(1).max(200).default(50) }),
+      inputSchema: z.object({
+        page: pageNumber,
+        page_size: z.int().min(1).max(200).default(50),
+        file_ids: onlyIn,
+      }),
       outputSchema: z.object({
         files: z.array(file),
         total: z.number(),
@@ -127,8 +135,8 @@ export function createMcpServer(
       }),
       annotations: { readOnlyHint: true, openWorldHint: false },
     },
-    ({ page, page_size }) =>
-      run(async () => presentList(await library.listFiles(page, page_size), page, page_size)),
+    ({ page, page_size, file_ids }) =>
+      run(async () => presentList(await library.listFiles(page, page_size, file_ids), page, page_size)),
   );

   server.registerTool(
@@ -165,6 +173,7 @@ export function createMcpServer(
       inputSchema: z.object({
         query: z.string().min(1).max(2000),
         limit: z.int().min(1).max(MAX_SEARCH_RESULTS).default(8),
+        file_ids: onlyIn,
       }),
       outputSchema: z.object({
         results: z.array(
@@ -179,7 +188,8 @@ export function createMcpServer(
       }),
       annotations: { readOnlyHint: true, openWorldHint: false },
     },
-    ({ query, limit }) => run(async () => presentHits(await library.search(query, limit))),
+    ({ query, limit, file_ids }) =>
+      run(async () => presentHits(await library.search(query, limit, file_ids))),
   );

   server.registerTool(
diff --git a/MCP-server/src/stores/memory-store.ts b/MCP-server/src/stores/memory-store.ts
index 35abc85..e23cf1c 100644
--- a/MCP-server/src/stores/memory-store.ts
+++ b/MCP-server/src/stores/memory-store.ts
@@ -1,7 +1,14 @@
 import { splitWords } from '../library/clean-text.ts';
 import { LibraryError } from '../library/errors.ts';
 import type { LibraryStore } from '../library/store.ts';
-import type { Chunk, ChunkHit, FileContent, FileRecord, Section } from '../library/types.ts';
+import type {
+  Chunk,
+  ChunkHit,
+  CollectionRecord,
+  FileContent,
+  FileRecord,
+  Section,
+} from '../library/types.ts';

 interface StoredChunk {
   chunk: Omit<Chunk, 'embedding'>;
@@ -21,6 +28,7 @@ const PARTIAL_WEIGHT = 0.4;
 export class MemoryStore implements LibraryStore {
   /** In the order they were added. */
   readonly #files = new Map<string, StoredFile>();
+  readonly #collections = new Map<string, CollectionRecord>();

   async createFile(file: FileRecord): Promise<void> {
     if (this.#files.has(file.id)) throw new Error(`File ${file.id} already exists`);
@@ -49,8 +57,12 @@ export class MemoryStore implements LibraryStore {
     return this.#find((record) => record.origin === 'saved_text' && record.name.toLowerCase() === wanted);
   }

-  async listFiles(offset: number, limit: number): Promise<{ files: FileRecord[]; total: number }> {
-    const newestFirst = [...this.#files.values()].reverse();
+  async listFiles(
+    offset: number,
+    limit: number,
+    fileIds?: string[],
+  ): Promise<{ files: FileRecord[]; total: number }> {
+    const newestFirst = [...this.#files.values()].filter(isIn(fileIds)).reverse();
     const files = newestFirst.slice(offset, offset + limit).map((file) => structuredClone(file.record));
     return { files, total: newestFirst.length };
   }
@@ -72,26 +84,56 @@ export class MemoryStore implements LibraryStore {
   }

   async deleteFile(id: string): Promise<boolean> {
+    for (const collection of this.#collections.values()) {
+      collection.fileIds = collection.fileIds.filter((fileId) => fileId !== id);
+    }
     return this.#files.delete(id);
   }

-  async searchByMeaning(embedding: number[], limit: number): Promise<ChunkHit[]> {
+  async listCollections(): Promise<CollectionRecord[]> {
+    return structuredClone([...this.#collections.values()]);
+  }
+
+  async createCollection(collection: CollectionRecord): Promise<void> {
+    this.#collections.set(collection.id, structuredClone(collection));
+  }
+
+  async updateCollection(
+    id: string,
+    changes: Partial<Pick<CollectionRecord, 'name' | 'description'>>,
+  ): Promise<void> {
+    const collection = this.#collections.get(id);
+    if (collection) Object.assign(collection, changes);
+  }
+
+  async deleteCollection(id: string): Promise<boolean> {
+    return this.#collections.delete(id);
+  }
+
+  async setFileCollections(fileId: string, collectionIds: string[]): Promise<void> {
+    for (const collection of this.#collections.values()) {
+      const others = collection.fileIds.filter((id) => id !== fileId);
+      collection.fileIds = collectionIds.includes(collection.id) ? [...others, fileId] : others;
+    }
+  }
+
+  async searchByMeaning(embedding: number[], limit: number, fileIds?: string[]): Promise<ChunkHit[]> {
     const query = toUnitVector(embedding);
-    return this.#rank(limit, ({ vector }) => {
+    return this.#rank(limit, fileIds, ({ vector }) => {
       let similarity = 0;
       for (let i = 0; i < query.length; i++) similarity += query[i]! * vector[i]!;
       return similarity;
     });
   }

-  async searchByWords(terms: string[], limit: number): Promise<ChunkHit[]> {
-    const chunks = this.#readyFiles().flatMap((file) => file.chunks);
+  async searchByWords(terms: string[], limit: number, fileIds?: string[]): Promise<ChunkHit[]> {
+    const chunks = this.#readyFiles(fileIds).flatMap((file) => file.chunks);
     // Rare terms count for more.
     const weights = terms.map((term) => {
       const matches = chunks.filter(({ chunk }) => chunk.searchText.includes(term)).length;
       return { term, weight: Math.log(1 + chunks.length / (matches + 0.5)) };
     });
-    return this.#rank(limit, ({ chunk }) => {
+    return this.#rank(limit, fileIds, ({ chunk }) => {
       const present = weights.filter(({ term }) => chunk.searchText.includes(term));
       if (present.length === 0) return -Infinity;
       const words = splitWords(chunk.searchText);
@@ -101,6 +143,7 @@ export class MemoryStore implements LibraryStore {

   async close(): Promise<void> {
     this.#files.clear();
+    this.#collections.clear();
   }

   #find(matches: (record: FileRecord) => boolean): FileRecord | null {
@@ -108,12 +151,12 @@ export class MemoryStore implements LibraryStore {
     return null;
   }

-  #readyFiles(): StoredFile[] {
-    return [...this.#files.values()].filter((file) => file.record.status === 'ready');
+  #readyFiles(fileIds?: string[]): StoredFile[] {
+    return [...this.#files.values()].filter(isIn(fileIds)).filter((file) => file.record.status === 'ready');
   }

-  #rank(limit: number, score: (chunk: StoredChunk) => number): ChunkHit[] {
-    return this.#readyFiles()
+  #rank(limit: number, fileIds: string[] | undefined, score: (chunk: StoredChunk) => number): ChunkHit[] {
+    return this.#readyFiles(fileIds)
       .flatMap((file) => file.chunks.map((stored) => ({ stored, file, score: score(stored) })))
       .filter((hit) => hit.score !== -Infinity)
       .sort((a, b) => b.score - a.score)
@@ -122,6 +165,12 @@ export class MemoryStore implements LibraryStore {
   }
 }

+/** Without a list, every file is in it. With an empty list, no file is. */
+function isIn(fileIds?: string[]): (file: StoredFile) => boolean {
+  const ids = fileIds && new Set(fileIds);
+  return ({ record }) => !ids || ids.has(record.id);
+}
+
 /** More matches score higher, but with smaller and smaller steps. */
 function scoreTerm(term: string, words: string[]): number {
   const exact = words.filter((word) => word === term).length;
diff --git a/MCP-server/test/collections.test.ts b/MCP-server/test/collections.test.ts
new file mode 100644
index 0000000..c226616
--- /dev/null
+++ b/MCP-server/test/collections.test.ts
@@ -0,0 +1,83 @@
+import { afterEach, beforeEach, expect, it } from 'vitest';
+import type * as Ui from '../../barbot/src/api/types.ts';
+import { startApp, type TestApp } from './helpers/app.ts';
+
+let app: TestApp;
+beforeEach(async () => {
+  app = await startApp();
+});
+afterEach(() => app.close());
+
+/** Like app.api, but some of these answers have no body. */
+async function call(method: string, path: string, body?: unknown) {
+  const response = await fetch(`${app.url}/api${path}`, {
+    method,
+    headers: { authorization: 'Bearer test-token-0123456789', 'content-type': 'application/json' },
+    ...(body !== undefined && { body: typeof body === 'string' ? body : JSON.stringify(body) }),
+  });
+  const text = await response.text();
+  // eslint-disable-next-line @typescript-eslint/no-explicit-any
+  return { status: response.status, body: text ? (JSON.parse(text) as any) : null };
+}
+const list = async () => (await call('GET', '/collections')).body as Ui.Collection[];
+const create = async (name: string) => (await call('POST', '/collections', { name })).body as Ui.Collection;
+
+it('creates, changes and deletes a collection', async () => {
+  const created = await call('POST', '/collections', { name: ' נהלי HR ', description: ' שכר ' });
+  expect(created).toEqual({
+    status: 201,
+    body: {
+      id: expect.any(String),
+      name: 'נהלי HR',
+      description: 'שכר',
+      documentIds: [],
+      createdAt: expect.stringMatching(/Z$/),
+    },
+  });
+  const { id } = created.body;
+  expect(await call('PATCH', `/collections/${id}`, { description: '' })).toMatchObject({
+    status: 200,
+    body: { name: 'נהלי HR', description: '' },
+  });
+  expect((await call('PATCH', `/collections/${id}`, { name: 'נהלי hr' })).status).toBe(200); // its own name
+  expect(await call('DELETE', `/collections/${id}`)).toEqual({ status: 204, body: null });
+  expect((await call('DELETE', `/collections/${id}`)).body.error.code).toBe('COLLECTION_NOT_FOUND');
+  expect(await list()).toEqual([]);
+});
+
+it('refuses a name that is taken, empty or too long, and a broken body', async () => {
+  await create('Security');
+  const other = await create('Other');
+  const taken = { status: 409, body: { error: { code: 'COLLECTION_EXISTS' } } };
+  expect(await call('POST', '/collections', { name: 'SECURITY' })).toMatchObject(taken);
+  expect(await call('PATCH', `/collections/${other.id}`, { name: 'security' })).toMatchObject(taken);
+  for (const body of [{ name: '  ' }, { name: 'x'.repeat(61) }, {}, '{"name":']) {
+    expect(await call('POST', '/collections', body)).toMatchObject({
+      status: 400,
+      body: { error: { code: 'INVALID_INPUT' } },
+    });
+  }
+  // Two requests at once cannot both get the same name.
+  const both = await Promise.all([1, 2].map(() => call('POST', '/collections', { name: 'Race' })));
+  expect(both.map(({ status }) => status).sort()).toEqual([201, 409]);
+});
+
+it('puts a document in several collections, all or nothing', async () => {
+  const file = await app.addUpload('a.md', 'text');
+  const [a, b] = [await create('A'), await create('B')];
+  const assign = (collectionIds: unknown, id = file.id) =>
+    call('PUT', `/documents/${id}/collections`, { collectionIds });
+  const members = async () => (await list()).map(({ documentIds }) => documentIds);
+
+  expect(await assign([a.id, b.id, b.id])).toEqual({ status: 204, body: null });
+  expect(await members()).toEqual([[file.id], [file.id]]);
+  expect(await assign([a.id, 'unknown'])).toMatchObject({ status: 404 });
+  expect(await members()).toEqual([[file.id], [file.id]]);
+  expect((await assign([a.id], 'unknown')).body.error.code).toBe('FILE_NOT_FOUND');
+  expect((await assign('no list')).status).toBe(400);
+
+  await call('DELETE', `/collections/${a.id}`);
+  expect((await app.api('/api/documents')).body).toHaveLength(1);
+  await app.tool('delete_file', { file_id: file.id });
+  expect(await members()).toEqual([[]]);
+});
diff --git a/MCP-server/test/documents-api.test.ts b/MCP-server/test/documents-api.test.ts
index ff13d64..35633ed 100644
--- a/MCP-server/test/documents-api.test.ts
+++ b/MCP-server/test/documents-api.test.ts
@@ -2,7 +2,7 @@ import { mkdir, readdir, writeFile } from 'node:fs/promises';
 import { join } from 'node:path';
 import { afterEach, beforeEach, expect, it } from 'vitest';
 import type * as Ui from '../../barbot/src/api/types.ts';
-import type { toDocument, toPassages, toSearchHit } from '../src/api/ui-format.ts';
+import type { toCollection, toDocument, toPassages, toSearchHit } from '../src/api/ui-format.ts';
 import { FakeEmbedder, startApp, tempFolder, TOKEN, type TestApp } from './helpers/app.ts';
 import { makePdf } from './helpers/pdf.ts';

@@ -12,6 +12,7 @@ export type Contract = [
   Fits<ReturnType<typeof toDocument>, Ui.KnowledgeDocument>,
   Fits<ReturnType<typeof toPassages>, Ui.Passage[]>,
   Fits<ReturnType<typeof toSearchHit>, Ui.SearchHit>,
+  Fits<ReturnType<typeof toCollection>, Ui.Collection>,
 ];

 let app: TestApp;
@@ -67,6 +68,9 @@ it('takes an upload from processing to ready', async () => {
         status: 'processing',
         error: null,
         uploadedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT.*Z$/),
+        version: 1,
+        versionUploadedAt: expect.any(String),
+        replacement: null,
       },
     ],
     rejected: [],
diff --git a/MCP-server/test/server.test.ts b/MCP-server/test/server.test.ts
index 852122d..4b2f3ae 100644
--- a/MCP-server/test/server.test.ts
+++ b/MCP-server/test/server.test.ts
@@ -106,10 +106,14 @@ describe('HTTP mode', () => {
     expect((await fetch(`${app.url}/docs`)).status).toBe(200);
     const docs = (await (await fetch(`${app.url}/docs-json`)).json()) as { paths: object };
     expect(Object.keys(docs.paths).sort()).toEqual([
+      '/api/collections',
+      '/api/collections/{id}',
       '/api/documents',
       '/api/documents/{id}',
+      '/api/documents/{id}/collections',
       '/api/documents/{id}/content',
       '/api/documents/{id}/passages',
+      '/api/documents/{id}/replacement',
       '/api/documents/{id}/retry',
       '/api/files',
       '/api/files/{id}',
diff --git a/MCP-server/test/store-contract.ts b/MCP-server/test/store-contract.ts
index f0cf256..8a3f504 100644
--- a/MCP-server/test/store-contract.ts
+++ b/MCP-server/test/store-contract.ts
@@ -71,6 +71,53 @@ export const STORE_CHECKS: Record<string, (store: LibraryStore) => Promise<void>
     assert.equal((await store.searchByMeaning(vector(1), 10)).length, 1);
   },

+  'keeps collections, and takes deleted files out of them': async (store) => {
+    const [a, b] = [record(), record()];
+    for (const file of [a, b]) await store.createFile(file);
+    const first = {
+      id: randomUUID(),
+      name: 'נהלי HR',
+      description: '',
+      fileIds: [],
+      createdAt: '2026-01-01',
+    };
+    const second = { ...first, id: randomUUID(), name: 'Second', createdAt: '2026-01-02' };
+    for (const collection of [first, second]) await store.createCollection(collection);
+    const files = async () => (await store.listCollections()).map(({ fileIds }) => fileIds);
+
+    await store.setFileCollections(a.id, [first.id, second.id, second.id]);
+    await store.setFileCollections(b.id, [second.id]);
+    assert.deepEqual(await files(), [[a.id], [a.id, b.id]]);
+    await store.setFileCollections(b.id, []);
+    await store.updateCollection(first.id, { description: 'HR' });
+    assert.deepEqual((await store.listCollections())[0], { ...first, description: 'HR', fileIds: [a.id] });
+    await store.deleteFile(a.id);
+    assert.deepEqual(await files(), [[], []]);
+    assert.equal(await store.deleteCollection(first.id), true);
+    assert.equal(await store.deleteCollection(first.id), false);
+    assert.equal((await store.listFiles(0, 10)).total, 1);
+  },
+
+  'searches and lists only the given files': async (store) => {
+    const wanted = await add(store, ['one match']);
+    for (let i = 0; i < 5; i++) await add(store, ['match match match']);
+    const only = [wanted.id, randomUUID()]; // an unknown ID is ignored
+    for (const hits of [
+      await store.searchByWords(['match'], 1, only),
+      await store.searchByMeaning(vector(1), 1, only),
+    ]) {
+      assert.deepEqual(
+        hits.map(({ chunk }) => chunk.fileId),
+        [wanted.id],
+      );
+    }
+    assert.equal((await store.listFiles(0, 10, only)).total, 1);
+    // An empty list means no files. It must never mean all of them.
+    assert.deepEqual(await store.searchByWords(['match'], 9, []), []);
+    assert.deepEqual(await store.searchByMeaning(vector(1), 9, []), []);
+    assert.equal((await store.listFiles(0, 10, [])).total, 0);
+  },
+
   'keeps the old content when a replacement fails': async (store) => {
     const file = await add(store, ['old text']);
     const broken = content(file.id, ['new text', 'more']);
@@ -192,6 +239,9 @@ function record(changes: Partial<FileRecord> = {}): FileRecord {
     progress: null,
     error: null,
     warnings: [],
+    version: 1,
+    versionCreatedAt: '2026-01-01T00:00:00.000Z',
+    replacement: null,
     createdAt: '2026-01-01T00:00:00.000Z',
     updatedAt: '2026-01-01T00:00:00.000Z',
     ...changes,
diff --git a/MCP-server/test/versions.test.ts b/MCP-server/test/versions.test.ts
new file mode 100644
index 0000000..0c70926
--- /dev/null
+++ b/MCP-server/test/versions.test.ts
@@ -0,0 +1,144 @@
+import { readdir } from 'node:fs/promises';
+import { join } from 'node:path';
+import { afterEach, beforeEach, expect, it } from 'vitest';
+import type * as Ui from '../../barbot/src/api/types.ts';
+import { FakeEmbedder, startApp, TOKEN, type TestApp } from './helpers/app.ts';
+
+let app: TestApp;
+let embedder: FakeEmbedder;
+let id: string;
+
+beforeEach(async () => {
+  embedder = new FakeEmbedder();
+  app = await startApp({}, embedder);
+  id = (await app.addUpload('old.md', 'apples are red')).id;
+});
+afterEach(() => app.close());
+
+const document = async () =>
+  ((await app.api('/api/documents')).body as Ui.KnowledgeDocument[]).find((item) => item.id === id)!;
+const found = async (query: string) =>
+  ((await app.api(`/api/search?q=${query}`)).body as Ui.SearchHit[]).map(({ text }) => text);
+const cancel = async () =>
+  (
+    await fetch(`${app.url}/api/documents/${id}/replacement`, {
+      method: 'DELETE',
+      headers: { authorization: `Bearer ${TOKEN}` },
+    })
+  ).status;
+
+function replace(name: string, text: string, target = id) {
+  const form = new FormData();
+  form.append('file', new Blob([text]), name);
+  return app.api(`/api/documents/${target}/replacement`, { method: 'POST', body: form });
+}
+
+/** Waits until no new version is being indexed. */
+async function settled(): Promise<Ui.KnowledgeDocument> {
+  for (;;) {
+    const current = await document();
+    if (current.status !== 'processing' && current.replacement?.status !== 'processing') return current;
+    await new Promise((resolve) => setTimeout(resolve, 10));
+  }
+}
+
+it('uses the old version until the new one is ready', async () => {
+  const before = await document();
+  const resume = embedder.pause();
+  const { status, body } = await replace('new.md', 'bananas are yellow');
+  expect(status).toBe(202);
+  expect(body).toEqual({ ...before, replacement: { name: 'new.md', status: 'processing', error: null } });
+  expect(await found('apples')).toEqual(['apples are red']);
+  expect(await app.readAll(id)).toBe('apples are red');
+
+  resume();
+  expect(await settled()).toMatchObject({
+    name: 'new.md',
+    version: 2,
+    uploadedAt: before.uploadedAt,
+    replacement: null,
+  });
+  expect(await found('apples')).toEqual(['bananas are yellow']);
+  expect(await readdir(join(app.filesDir, id))).toHaveLength(1);
+});
+
+it('keeps the old version when the new one fails', async () => {
+  embedder.isDown = true;
+  await replace('new.md', 'bananas');
+  expect(await settled()).toMatchObject({
+    name: 'old.md',
+    status: 'ready',
+    version: 1,
+    replacement: { name: 'new.md', status: 'failed', error: 'internal' },
+  });
+  embedder.isDown = false;
+  expect(await app.readAll(id)).toBe('apples are red');
+  expect(await cancel()).toBe(204);
+  expect((await document()).replacement).toBeNull();
+});
+
+it('cancels, and can then get the same file again', async () => {
+  const resume = embedder.pause();
+  // Another file keeps the queue busy, so the new version is still waiting when it is cancelled.
+  await app.upload('busy.md', 'something else');
+  await replace('new.md', 'bananas');
+  expect(await cancel()).toBe(204);
+  expect((await document()).replacement).toBeNull();
+  await replace('new.md', 'bananas');
+  resume();
+  expect(await settled()).toMatchObject({ version: 2, replacement: null });
+  expect(await app.readAll(id)).toBe('bananas');
+  const copy = await fetch(`${app.url}/api/documents/${id}/content`, {
+    headers: { authorization: `Bearer ${TOKEN}` },
+  });
+  expect(await copy.text()).toBe('bananas');
+});
+
+it('uses the newest of two new versions', async () => {
+  const resume = embedder.pause();
+  await replace('b.md', 'bananas');
+  await replace('c.md', 'cherries');
+  resume();
+  expect(await settled()).toMatchObject({ name: 'c.md', version: 2, replacement: null });
+  expect(await app.readAll(id)).toBe('cherries');
+});
+
+it('replaces a failed document at once, still as version 1', async () => {
+  embedder.isDown = true;
+  const { body } = await app.upload('broken.md', 'broken');
+  id = body.file.id;
+  expect(await settled()).toMatchObject({ status: 'failed', version: 1 });
+  embedder.isDown = false;
+  expect((await replace('fixed.md', 'broken')).body).toMatchObject({
+    name: 'fixed.md',
+    status: 'processing',
+  });
+  expect(await settled()).toMatchObject({ name: 'fixed.md', status: 'ready', version: 1, replacement: null });
+});
+
+it('refuses identical content, wrong types and unknown documents', async () => {
+  const error = (code: string) => ({ body: { error: { code } } });
+  expect(await replace('same.md', 'apples are red')).toMatchObject({ status: 409, ...error('SAME_CONTENT') });
+  expect(await replace('a.exe', 'x')).toMatchObject({ status: 415, ...error('UNSUPPORTED_TYPE') });
+  expect(await replace('a.txt', 'x')).toMatchObject({ status: 415, ...error('UNSUPPORTED_TYPE') });
+  expect(await replace('a.pdf', 'no PDF')).toMatchObject({ status: 415 });
+  expect(await replace('a.md', 'x', 'unknown')).toMatchObject({ status: 404, ...error('FILE_NOT_FOUND') });
+  expect(await document()).toMatchObject({ version: 1, replacement: null });
+  expect(await app.leftovers()).toEqual([]);
+});
+
+it('counts versions of saved texts, and limits the tools to the given files', async () => {
+  const save = (text: string) => app.tool('save_text', { name: 'n.md', text, overwrite: true });
+  id = (await save('first')).data.file.id;
+  await save('second');
+  expect(await document()).toMatchObject({ version: 2, replacement: null });
+
+  const names = async (file_ids?: string[]) =>
+    (await app.tool('search_files', { query: 'apples', file_ids })).data.results.map(
+      (hit: { file_name: string }) => hit.file_name,
+    );
+  expect((await names()).sort()).toEqual(['n.md', 'old.md']);
+  expect(await names([id])).toEqual(['n.md']);
+  expect(await names([])).toEqual([]);
+  expect((await app.tool('list_files', { file_ids: [id] })).data).toMatchObject({ total: 1 });
+});
diff --git a/agent/src/agent.ts b/agent/src/agent.ts
index c322bd5..8ef0b9b 100644
--- a/agent/src/agent.ts
+++ b/agent/src/agent.ts
@@ -5,7 +5,7 @@ import type { Config } from './config.ts';
 import type { ChatEvent, ChatTurn, Source } from './events.ts';
 import type { ToolCall } from './model.ts';
 import type { Models } from './models.ts';
-import type { FileList, ToolResult, Tools } from './tools.ts';
+import { limitTools, type FileList, type ToolResult, type Tools } from './tools.ts';

 /** Model calls for one question. The last one gets no tools, so it has to answer. */
 const MAX_STEPS = 4;
@@ -30,8 +30,8 @@ export class Agent {
   }

   /** Answers the last question. Errors are thrown, see toErrorCode. */
-  async *answer(turns: ChatTurn[], signal: AbortSignal): AsyncGenerator<ChatEvent> {
-    const tools = await this.#openTools();
+  async *answer(turns: ChatTurn[], signal: AbortSignal, fileIds?: string[]): AsyncGenerator<ChatEvent> {
+    const tools = limitTools(await this.#openTools(), fileIds);
     try {
       yield* this.#answer(turns, tools, signal);
     } finally {
diff --git a/agent/src/app.ts b/agent/src/app.ts
index 95dbb56..d13037d 100644
--- a/agent/src/app.ts
+++ b/agent/src/app.ts
@@ -13,6 +13,8 @@ const chatSchema = z.object({
       message: 'must take turns, starting with user',
     })
     .refine((messages) => messages.at(-1)?.role === 'user', { message: 'must end with a question' }),
+  /** Answer only from these documents. Missing means all of them, and an empty list means none. */
+  documentIds: z.array(z.string().max(100)).max(10_000).optional(),
 });

 const choiceSchema = z.object({ label: z.string().max(200), apiKey: z.string().trim().max(1000).optional() });
@@ -52,6 +54,7 @@ export function createApp(agent: Agent, models: Models, token: string, tokenLimi
     const input = chatSchema.safeParse(request.body);
     if (!input.success) return sendError(response, 400, 'INVALID_INPUT', z.prettifyError(input.error));

+    const { messages, documentIds } = input.data;
     // The UI closes the connection when the user stops the answer.
     const stop = new AbortController();
     response.on('close', () => stop.abort());
@@ -60,7 +63,7 @@ export function createApp(agent: Agent, models: Models, token: string, tokenLimi
     const send = ({ type, ...data }: ChatEvent) =>
       response.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
     try {
-      for await (const event of agent.answer(input.data.messages, stop.signal)) send(event);
+      for await (const event of agent.answer(messages, stop.signal, documentIds)) send(event);
     } catch (error) {
       if (stop.signal.aborted) return;
       console.error('Answering failed:', error);
diff --git a/agent/src/events.ts b/agent/src/events.ts
index 7bf4b01..097612a 100644
--- a/agent/src/events.ts
+++ b/agent/src/events.ts
@@ -27,6 +27,8 @@ export interface ModelList {
   local: string[];
   /** These need an API key. */
   online: string[];
+  /** Tells the UI that `documentIds` in a question is obeyed. */
+  canLimitDocuments: true;
 }

 export type ModelErrorCode = 'invalid_key' | 'unreachable' | 'model_not_found';
diff --git a/agent/src/models.ts b/agent/src/models.ts
index 3f012a9..94abf8d 100644
--- a/agent/src/models.ts
+++ b/agent/src/models.ts
@@ -41,6 +41,7 @@ export class Models {
       current: this.#label,
       local: [model, ...localModels].map(({ label }) => label),
       online: onlineModels.map(({ label }) => label),
+      canLimitDocuments: true,
     };
   }

diff --git a/agent/src/tools.ts b/agent/src/tools.ts
index d3d94cb..49012ad 100644
--- a/agent/src/tools.ts
+++ b/agent/src/tools.ts
@@ -66,6 +66,37 @@ export async function connectTools(url: string, token: string, allowed: string[]
   };
 }

+const LIMITED_TOOLS = ['search_files', 'list_files'];
+
+/**
+ * Keeps every tool call inside the files the user chose. The model never sees or sets `file_ids`.
+ * Without a list, all files are used. With an empty list, none are.
+ */
+export function limitTools(tools: Tools, fileIds?: string[]): Tools {
+  return {
+    ...tools,
+    list: tools.list.map((tool) => ({ ...tool, parameters: withoutFileIds(tool.parameters) })),
+    call: async (name, input, signal) => {
+      const rest = without(input, 'file_ids');
+      if (!fileIds) return tools.call(name, rest, signal);
+      if (LIMITED_TOOLS.includes(name)) return tools.call(name, { ...rest, file_ids: fileIds }, signal);
+      if (typeof input.file_id === 'string' && fileIds.includes(input.file_id)) {
+        return tools.call(name, rest, signal);
+      }
+      return { text: 'The user limited this question to other files.', isError: true };
+    },
+  };
+}
+
+function withoutFileIds(parameters: Record<string, unknown>): Record<string, unknown> {
+  if (!parameters.properties) return parameters;
+  return { ...parameters, properties: without(parameters.properties as Record<string, unknown>, 'file_ids') };
+}
+
+function without(object: Record<string, unknown>, key: string): Record<string, unknown> {
+  return Object.fromEntries(Object.entries(object).filter(([name]) => name !== key));
+}
+
 /** The places must be named like in GET /api/documents/:id/passages, so the UI can open them. */
 function toSource({ file_id, file_name, location, text }: SearchResults['results'][number]): Source {
   const source = { documentId: file_id, documentName: file_name, passage: text.trim() };
diff --git a/agent/test/limit-tools.test.ts b/agent/test/limit-tools.test.ts
new file mode 100644
index 0000000..fa3fc21
--- /dev/null
+++ b/agent/test/limit-tools.test.ts
@@ -0,0 +1,46 @@
+import { expect, it } from 'vitest';
+import { limitTools, type Tools } from '../src/tools.ts';
+
+const signal = new AbortController().signal;
+
+function fakeTools() {
+  const calls: [string, Record<string, unknown>][] = [];
+  const parameters = { type: 'object', properties: { query: {}, file_ids: {} } };
+  const tools: Tools = {
+    list: [{ name: 'search_files', description: '', parameters }],
+    call: async (name, input) => {
+      calls.push([name, input]);
+      return { text: '', isError: false };
+    },
+    close: async () => {},
+  };
+  return { calls, tools };
+}
+
+it('sets the files itself, whatever the model sends', async () => {
+  const { calls, tools } = fakeTools();
+  const limited = limitTools(tools, ['a']);
+  await limited.call('search_files', { query: 'q', file_ids: ['b'] }, signal);
+  await limited.call('list_files', {}, signal);
+  await limitTools(tools, []).call('search_files', { query: 'q' }, signal);
+  expect(calls).toEqual([
+    ['search_files', { query: 'q', file_ids: ['a'] }],
+    ['list_files', { file_ids: ['a'] }],
+    ['search_files', { query: 'q', file_ids: [] }],
+  ]);
+  expect(limited.list[0]!.parameters).toEqual({ type: 'object', properties: { query: {} } });
+});
+
+it('refuses other files in tools that take one file', async () => {
+  const { calls, tools } = fakeTools();
+  const limited = limitTools(tools, ['a']);
+  expect((await limited.call('read_file', { file_id: 'b' }, signal)).isError).toBe(true);
+  expect((await limited.call('read_file', { file_id: 'a' }, signal)).isError).toBe(false);
+  expect(calls).toEqual([['read_file', { file_id: 'a' }]]);
+});
+
+it('changes nothing without a limit, except that the model cannot invent one', async () => {
+  const { calls, tools } = fakeTools();
+  await limitTools(tools).call('search_files', { query: 'q', file_ids: ['invented'] }, signal);
+  expect(calls).toEqual([['search_files', { query: 'q' }]]);
+});
diff --git a/agent/test/models.test.ts b/agent/test/models.test.ts
index 5c72ad7..3dc2426 100644
--- a/agent/test/models.test.ts
+++ b/agent/test/models.test.ts
@@ -164,6 +164,7 @@ it('lists the models, starting with the built-in one', async () => {
     current: 'Qwen',
     local: ['Qwen', 'Phi', 'Missing', 'Wrong address', 'Not an address', 'Internet'],
     online: ['Claude', 'GPT', 'Gone'],
+    canLimitDocuments: true,
   });
 });

```
