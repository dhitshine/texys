# TeXys

TeXys is a local-first browser LaTeX IDE where users author, compile, and synchronize multi-file LaTeX projects without a compile server.

## Language

### Workspace

**Project**:
A self-contained LaTeX workspace consisting of source files, assets, and local compilation settings such as engine and main file.
_Avoid_: Document, workspace, folder

**Conflict Copy**:
A local copy of a user's modified file preserved alongside the incoming remote version when both sides changed the same file.
_Avoid_: Merge file, backup file

### Synchronization

**WebDAV Sync**:
Workspace-wide synchronization that mirrors eligible local Projects to a single remote WebDAV folder. Projects with a Repository Binding are excluded.
_Avoid_: Cloud sync, global sync

**GitHub Connection**:
A user's GitHub access credential and verified identity used to access GitHub repositories.
_Avoid_: GitHub login, GitHub account

**Repository Binding**:
A one-to-one link between a local Project and a specific GitHub repository, branch, and optional Base Path.
_Avoid_: GitHub sync config, remote mapping, GitHub link

**Base Path**:
An optional relative subfolder inside a GitHub repository that acts as the root directory of a bound Project; when empty, the repository root is used.
_Avoid_: Root folder, sync directory, branch path

**Pull**:
An explicit operation that retrieves the latest remote changes for a bound Project and reconciles them with local files.
_Avoid_: Sync down, fetch

**Push**:
An explicit operation that publishes local changes for a bound Project as a single atomic commit on the bound remote branch.
_Avoid_: Sync up, upload
