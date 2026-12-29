# Per-Project GitHub Repository Binding with Optional Base Path

**Status:** accepted

TeXys integrates with GitHub via per-project `Repository Binding` (`owner`, `repo`, `branch`, and optional `Base Path`) using a browser-stored Personal Access Token (PAT) and the GitHub Git Data API, keeping each bound Project mutually exclusive with `WebDAV Sync` and committing zero proprietary TeXys metadata files into Git. This enables standard LaTeX repository workflows, multi-author collaboration (branches and Pull Requests), and monorepo/multi-document subfolders without requiring a backend OAuth server or polluting user repositories.

## Considered Options

- **Single GitHub Vault Repo (mirroring WebDAV `texys-sync/`):** Rejected because bundling all projects under one repo with UUID directories prevents per-paper collaboration and risks single-repo bloat and Git tree truncation.
- **GitHub OAuth Web/Device Flow:** Rejected for v1 because TeXys deploys as a pure static SPA with no backend server to hold an OAuth `client_secret` or proxy token exchanges past GitHub's CORS restrictions.
- **Per-file Contents API (`PUT /contents/{path}`) & `.texys.json` manifest:** Rejected because Contents API creates one commit per file instead of atomic multi-file commits, and committing proprietary config files pollutes collaborator repositories.

## Consequences

- `WebDAV Sync` must skip any local Project that has a `Repository Binding` to prevent split-brain conflicts, leaked `Conflict Copy` files, and cross-remote tombstone deletions.
- Unauthenticated public imports fetch file blobs from `raw.githubusercontent.com` by commit SHA (avoiding `codeload.github.com` CORS blocks and the 60 req/hr unauthenticated API limit), while private/write operations require a PAT (`Contents: Read and write`).
- Creating new GitHub repositories via API is deferred because Fine-grained PATs scoped to selected repositories cannot call `POST /user/repos`; users create empty repositories on GitHub and TeXys bootstraps the initial commit on first Push.
- Project settings (`engine`, `mainFile`) are inferred from standard `% !TEX` magic comments plus existing auto-detection heuristics and kept locally in IndexedDB.
