---
title: 'ADR 0049: Media — project-scoped records, bytes behind a blob seam'
description: Images and video are media records, `KEY-mN`, that belong to one project and never change. Their facts live in the SQL store and their bytes behind a blob seam with a directory driver and an S3-compatible driver. Text embeds media as `![alt](mimir:KEY-mN)`, which is the only image reference the console shows inline. An embed links the media to its node or seed in the same write, and a link stays until it is unlinked. The host is the only way to the bytes, over HTTP routes beside tRPC, reached through the Engine's `mediaBytes` namespace.
status: accepted
date: 2026-12-12
---

# ADR 0049: Media — project-scoped records, bytes behind a blob seam

**Media** is an image or a video uploaded to a project, and shown inline in
the descriptions and notes of initiatives, phases, tasks, and seeds as
evidence of an issue or of a fix. A **media record** holds the facts about one
file and has the id `KEY-mN`. Its bytes live in a **blob store** behind a
seam: an S3-compatible bucket on a host, and a directory on a CLI-only
install, in development, and in tests. Text **embeds** media with
`![alt](mimir:KEY-mN)`. A **media link** says that a node or a seed has the
media.

Until now Mimir held no bytes. Every stored value is a fact in the SQL store,
tRPC carries JSON, and a store export is one JSON document. Evidence for work
went to outside links, which the record does not own, an agent cannot
dependably open, and the operator cannot add from a phone. Media keeps the
evidence with the record it concerns, and keeps the SQL store to facts: the
bytes sit behind a seam.

The console shows every other Markdown image as a link reading "Image: alt",
because opening a record must never fetch a remote address. That would hand
the viewer's address and read time to whoever wrote the image in. The
artifact page's reader is the one surface that loads images today. A
`mimir:` reference can resolve only to bytes the host itself holds, so it is
safe to show inline on every surface, text an agent wrote included. The
reference is the safety mechanism, and the existing rule needs no exception.

Media is initiative MMR-876. Phase MMR-877 builds the record and the seam, and
the tasks that build the rest are named under _Consequences_.

## Decision

### A media record is permanent, immutable, and belongs to one project

A media record has these fields: its id, its project, content type, size in
bytes, pixel width and height, a SHA-256 content hash, alt text, its blob
key, the time it was created, and the time its bytes were removed. A video
adds its duration, where its container states one.

- **The id is `KEY-mN`.** `m` joins `RECORD_ID_LETTERS`, and each project
  keeps its own media counter, as it does for artifacts, seeds, deliveries,
  decisions, and briefs.
- **The record belongs to one project and nothing else.** An upload needs no
  owner. The New task sheet takes an image before its task exists, a
  promoted seed carries its text to the task, and one image can be cited by
  two records.
- **The record never changes.** No verb edits a media record. Its fields are
  set when it is added; the Engine computes the size, hash, and dimensions
  from the bytes it receives rather than trusting the caller. Only the
  removed time is written later, once.
- **The record is permanent and its bytes are removable.** A media record is
  never deleted. `media remove` sets its removed time, then deletes its
  bytes, so a failed delete leaves bytes no live record names rather than a
  live record without bytes. Embeds of removed media still resolve, and
  render as removed.
- **The host stores what it is given.** It never transforms an upload. A
  later rendition, such as a transcode or a thumbnail, sits beside the
  original and never replaces it, so the original stays the record and
  anything derived can be made again.
- **Alt text is what a text reader gets.** The CLI, MCP, and any agent that
  cannot view the file read the alt text. An agent must supply it.

### Text embeds media by reference

`![alt](mimir:KEY-mN)` in any stored Markdown embeds media. Text names the
id, never a file or an address, so the console can later resolve the same
reference to a rendition without stored text changing.

- **A write refuses a reference that names no media record in its own
  project.** Every write that stores Markdown text checks its `mimir:`
  references and refuses the whole write when one names media that does not
  exist or belongs to another project. Nothing is written. Media whose bytes
  were removed still exists, so a reference to it is accepted.
- **Only a `mimir:` reference renders inline.** Every other image address
  stays a link, on every surface.

### A link says a record has the media; an embed says where its text shows it

The **media link** table ties a media record to a node or a seed in the same
project. Nodes and seeds link alike. Artifacts and other records whose text is
Markdown may embed media, which renders, but they take no links. A brief's
text is plain, not Markdown, and ADR 0048 refuses record ids in it, so a
brief cannot embed media.

- **An embed creates its link in the same write.** A write that stores a
  node's or a seed's text links every media record the text embeds and is
  not already linked. Text written as a note on a node links to that node. A
  promoted seed's text, carried to its task, links the task.
- **Media can be linked without being embedded.** `media link` adds a link,
  and `media add` can link the new record as it adds it.
- **A link stays until it is unlinked.** Editing an embed out of a text
  leaves its link in place; no write drops a link as a side effect. Only
  `media unlink` removes a link, and it is refused while that record's text
  still embeds the media. So every embed has a link, and a link can outlive
  its embed.
- **Media nothing links to is listed, never removed automatically.**

A node never moves to another project, so a link never crosses projects.

### Bytes live behind a blob seam

The **blob seam** has five operations: put a stream under a key, read a key
whole or by byte range, test whether a key exists, delete a key, and list the
keys under a prefix, so a check can find bytes no record names. It has
two drivers, a directory and an S3-compatible bucket, and both pass one
conformance suite.

- **A blob key is opaque: `KEY/<uuidv7>`.** The key is stored on the record
  and never worked out from the media id. The project prefix keeps one
  board's bytes together for backup and export.
- **Bytes are written before the record.** An upload streams its bytes under
  a new key, then commits the record in one transaction that allocates its
  id. A failure between the two leaves bytes no record names, never a record
  without its bytes. The health check that phase MMR-881 adds lists both
  kinds of drift.
- **Identical uploads are separate records with separate bytes.** Removing
  one record's bytes never touches another's. The stored hash still shows
  duplicates.

### The host is the only way to the bytes

- **The bucket is private.** No browser or agent gets a presigned link to it.
  The host reads and writes every byte, so the access rules live in one
  place.
- **Bytes travel over HTTP routes on the host, beside `/trpc`,** which stays
  JSON. A read route serves bytes and an upload route accepts them. An
  upload from a paired device is checked as `/trpc` checks a call: its
  version header against the ADR 0038 version window, and its bearer token.
  The console uploads from its own origin and passes the same-origin check
  its server functions pass.
- **The read route is as open as the console.** It serves media by id to
  whatever can reach the host, as every record is served today, and needs no
  token or version header, so a browser can load an embed. Console
  authentication (MMR-456) covers it when it lands.
- **A media response cannot run as a page.** It carries the stored content
  type, forbids content sniffing, and sets a sandboxing content security
  policy, so an uploaded file never executes on the console's origin.

Who may do what:

| Caller | Upload | Read bytes | Embed |
| --- | --- | --- | --- |
| Console | Yes | Yes | Yes |
| Paired agent (CLI, MCP) | Yes | Yes, written to a local path | Yes |
| Host-run agent (ADR 0041 grant) | No | Yes | Yes, by `mimir:` reference only |

### The Engine carries bytes in a `mediaBytes` namespace

Every Engine method is typed by a zod schema and travels over tRPC as JSON
(ADR 0034). A byte stream fits neither, so the two byte operations get a
namespace of their own, as the console's views did:

- **`mediaBytes.put(meta, body)`** takes the project, the content type, the
  declared size, alt text, and an optional link target as `meta`, and the
  bytes as a `ReadableStream<Uint8Array>`. It returns the new media record.
- **`mediaBytes.read(id, range?)`** returns the media record and its bytes
  as a `ReadableStream<Uint8Array>`, whole or for one byte range.

The `meta` input and the returned record are typed by contract schemas like
any other method; only the body is a stream. `LocalEngine` passes the stream
to its blob driver, and `RemoteEngine` sends it to the host's byte routes
with `fetch`. Web streams are what Bun's `fetch`, request bodies, and S3
client all take, and a stream keeps a large video out of memory, which the
host container's 1 GiB limit requires.

Every other media operation is an ordinary flat Engine method over tRPC:

| CLI and MCP | Engine | Does |
| --- | --- | --- |
| `media add <file>` | `mediaBytes.put` | Uploads, creates `KEY-mN`, and can link it |
| `media get KEY-mN` | `mediaGet`, and `mediaBytes.read` to download | Shows the record and can write its bytes to a path |
| `media link KEY-mN <id>` | `mediaLink` | Links a node or a seed |
| `media unlink KEY-mN <id>` | `mediaUnlink` | Unlinks, refused while an embed remains |
| `media remove KEY-mN` | `mediaRemove` | Deletes the bytes and keeps the record |
| `media list` | `mediaList` | Lists a project's media, including what nothing links to |

The verbs sit under a `media` noun group. `attach` stays the artifact verb,
so both terms stay exact. File paths stay in the CLI and MCP layer, which
opens a file and passes the Engine a stream. MCP runs on the agent's own
machine over stdio, so `media add` and `media get` take a local path as an
MCP input. That is a stated exception to the rule that a file option gets no
tool input.

### Media is optional and explicit on a host

A host names its blob store in its configuration, or it runs with media off.
It never falls back to a directory on its own, because a Postgres host may
have no persistent volume to write to. With media off, uploads are refused
and an embed renders as off on this host. A CLI-only install keeps its bytes
in a directory in its data directory.

An embed renders in one of four states: shown inline, removed, bytes
missing, or media off on this host.

### Media follows its project's archive

Media belongs to its project, so ADR 0015's archive covers it as it covers
the project's artifacts. An archived project's media drops out of every
default read, its bytes are not served, and every media write against it is
refused until the project is unarchived.

## Why

- **The reference makes inline images safe without an exception.** It can
  only resolve to bytes this host holds, so the rule that opening a record
  never fetches a remote address holds on every surface.
- **Project scope fits how evidence arrives.** A screenshot is often taken
  before the record it belongs to exists, travels with a seed into its task,
  or is cited twice. Owning the record by one node would fight each case.
  Links carry "this record has it" without deciding ownership.
- **Links that stay make the list a fact, not a derivation of current
  text.** Dropping a link when text changes would need every text write to
  compare old and new text, and would remove a fact as a side effect. Mimir
  refuses input rather than dropping it, and an unlink is the explicit verb.
- **Bytes first means failure leaves an orphan, not a broken record.** A
  record is permanent, so a record whose bytes never arrived would stay
  broken forever. Bytes no record names are harmless and can be listed.
- **An opaque key keeps removal and identity simple.** A key built from the
  id would force the record to commit before its bytes. A content-addressed
  key would make one record's removal depend on every other record that
  shares the bytes.
- **One door keeps one access posture.** A presigned link would put a second
  access rule in the bucket, outside the host's guard and outside console
  authentication when it arrives.
- **Streams keep large files out of memory.** The host container's memory
  limit already made store export and import stream.

## Considered and rejected

- **Show images from one trusted outside origin.** Almost no work, but no
  phone upload, no dependable agent read, and the evidence stays outside the
  board.
- **A directory on the host's data volume first, S3 later.** The host image
  is read-only apart from one volume, and a Postgres host may mount none. The
  directory driver stays for the CLI-only install, development, and tests.
- **Media owned by one node, with links derived only from embeds.** Fails the
  upload made before its task exists and the image cited twice.
- **Links that drop when their embed is edited out.** Needs a source on every
  link and a text comparison on every write, and removes a fact silently.
- **Bytes as whole `Uint8Array` values on the Engine.** A whole video would sit
  in memory, against the container's limit.
- **File paths on the Engine.** A remote host cannot read a file on the
  agent's machine, so the remote Engine would read it anyway.
- **A key built from the id, `KEY/mN`.** The record would commit first, and a
  failed upload would leave a permanent record with no bytes.
- **A content-addressed key.** Removing one record's bytes would need a
  reference count across records.
- **Presigned links to the bucket.** A second access rule outside the host.
- **Transcoding on upload.** It needs ffmpeg in a read-only image, a job
  queue, and a processing state. Storing as given keeps it possible later,
  beside the original.

## Consequences

- **Mimir now holds bytes, in a second place.** A Postgres dump misses them,
  and so does the transfer document on its own. ADR 0032 makes `store
  export` the backup for either tier, so from MMR-900 on an export writes the
  bytes as a directory beside the document, and the backup is the pair. Until
  then, backing up a store that holds media means backing up its blob store
  too, and the host guide says so. Records and bytes can drift; the health
  check shows drift and nothing prevents it.
- **The schema and the transfer document both change.** The store gains the
  media and media link tables and a media counter on each project, on
  SQLite and Postgres, so the store schema version rises. The transfer
  document carries media records and links, so its version rises too. The
  bytes travel as a directory beside the document.
- **A second wire sits beside tRPC.** The byte routes are the first host
  routes outside `/trpc` to check a device token. No request body limit is
  configured today, so the upload route enforces its own cap as it reads.
- **`KEY-mN` counts as a record id wherever `RECORD_ID_LETTERS` is read,**
  including the daily brief's checks on cited ids.
- **Playback varies by browser.** Stored as given, some videos will not play
  where they are viewed; the player offers the file instead.
- **Uploads do not resume.** A long recording over a weak connection fails
  and starts over.
- **Settled by the tasks that build them:** configuration names, size caps,
  accepted types, and cache headers (MMR-890 to MMR-892, MMR-903); route
  paths (MMR-891, MMR-892); how a record read carries the facts of the media
  its text references, so the renderer makes no request per image (MMR-893);
  alt text defaults in the console (MMR-898); the narrowing of ADR 0041's
  image refusal to allow `mimir:` references (MMR-896); and the input pattern
  in ADR 0019 (MMR-897).

The phases and their tasks:

| Phase | Builds | Tasks |
| --- | --- | --- |
| MMR-877 | This record and the glossary; the tables on both stores; the blob seam and its two drivers; the Engine methods; the reference check and link-on-embed; media in the transfer document | MMR-883 to MMR-889 |
| MMR-878 | Host configuration with media off; the read route; the upload route; inline rendering | MMR-890 to MMR-893 |
| MMR-879 | `RemoteEngine` over the byte routes; the `media` verbs; the host-run agent rule | MMR-894 to MMR-896 |
| MMR-880 | The console input pattern; paste, drop, and pick; media lists on record and seed pages | MMR-897 to MMR-899 |
| MMR-881 | Media bytes in export and import; the health check for missing bytes | MMR-900, MMR-901 |
| MMR-882 | Range reads; large uploads in parts; the video player | MMR-902 to MMR-904 |
