# Kaggle Research Provider Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Add an isolated, CLI-backed Kaggle research and deterministic CSV-evaluation provider whose reports can inform, but never bypass, Lucky's supervised evolution.

**Architecture:** A host-side Node adapter executes allowlisted Kaggle CLI commands without a shell. State and untrusted artifacts live under `LUCKY_HOME/research`; typed discovery, quarantine, immutable experiments, deterministic evaluation and hashed reports are composed by one facade and exposed through explicit human CLI commands.

**Tech Stack:** TypeScript ESM, Node.js 22.18 built-ins (`node:child_process`, `node:fs`, `node:crypto`, `node:test`), Kaggle CLI 2.2.5/Python 3.11+ externally; no new npm runtime dependency.

**Spec:** `docs/superpowers/specs/2026-12-07-kaggle-research-provider-design.md`

## Global Constraints

- Work only in `worktree-kaggle-research-provider`; no merge, push, release, publication or changes to the original checkout.
- Do not create commits unless the user explicitly asks; retain evidence in the isolated working tree.
- No external code/notebook/model execution, archive extraction, remote write, upload or dependency installation from research material.
- Never accept credentials in prompts/arguments, print tokens or log raw credential values. Public research must work without authentication.
- Store credentials nowhere new; delegate authentication storage to the official Kaggle CLI.
- Store research state outside the repository/workspace under `LUCKY_HOME/research`; downloaded files stay in new per-artifact quarantine directories and are never the subprocess cwd.
- Preserve existing `evoluir` behavior and its `EXECUTAR`/`APROVAR`/`PUBLICAR` gates. Research is untrusted data and grants no authorization.
- Linux ARM64 is the only real-host compatibility target in this session. Windows tests are portable/unit only; Android is explicitly unsupported.
- Every implementation task follows RED→GREEN with `node --experimental-strip-types --test --no-warnings <test-file>`, then `npm run typecheck` when shared types change.

## Review Focus

- Malformed/partial CLI JSON and stderr containing secret-like text: bounded normalized errors without secret leakage (Tasks 2 and 3).
- Pre-existing files/symlinks and multiple files produced during download: quarantine must reject rather than select or overwrite (Task 4).
- Duplicate CSV headers, unequal valid-row sets and NaN-like values: comparison must use identical rows and fail explicitly (Task 5).
- Artifact/report mutation after hashing: every consumer revalidates SHA-256 and path containment (Tasks 4–6).
- Research text containing prompt instructions or attempts to name project paths: escaped/bounded evidence with no file-write/publication route (Tasks 6–7).

---

### Task 1: Security Contracts and Credential Boundary

**Files:**
- Create: `src/research/kaggle/policy.ts`
- Create: `src/research/kaggle/credentials.ts`
- Create: `src/research/kaggle/types.ts`
- Test: `test/kaggle-policy.test.ts`

**Interfaces:**
- Produces: `ResearchLimits`, `DEFAULT_RESEARCH_LIMITS`, `SecurityPolicy.validateQuery/validateDatasetHandle/validateRelativeFile/validateId`, `CredentialManager.inspect()/checkAuthentication()`.
- `ResearchLimits`: exact caps of 20 results, 30_000 ms process timeout, 1 MiB process output, 25 MiB download, 2 MiB CSV, 100_000 CSV rows and 64 KiB report prompt evidence.
- `CredentialManager` consumes an injected `authenticate(): Promise<void>` and environment/file probes; returns status metadata only, never credential material.

- [x] **Step 1: Write failing policy and credential tests**
  Cover exact handle/query/ID acceptance; rejection of empty/overlong input, absolute paths, `..`, backslash ambiguity, NUL and credentials passed as values. Test absent, valid and invalid authentication, sanitized errors, and POSIX loose-file rejection with mocked probes.

- [x] **Step 2: Verify RED**
  Run `node --experimental-strip-types --test --no-warnings test/kaggle-policy.test.ts`; expect module-not-found failure.

- [x] **Step 3: Implement the contracts**
  Use immutable limits and deterministic regex/path checks. `CredentialManager` detects supported environment/file sources without reading their contents and delegates authenticated `--mine` probing through the injected callback. Do not invoke `auth print-access-token` or implement token persistence.

- [x] **Step 4: Verify GREEN**
  Repeat the focused test and expect all assertions to pass.

### Task 2: Bounded CLI Client and Discovery

**Files:**
- Create: `src/research/kaggle/client.ts`
- Create: `src/research/kaggle/discovery.ts`
- Test: `test/kaggle-client.test.ts`

**Interfaces:**
- Consumes: Task 1 limits and validators.
- Produces: `KaggleCommandRunner`, `KaggleClient.searchDatasets/searchModels/searchNotebooks/downloadDataset/checkAuthentication`; `DatasetDiscovery`, `ModelDiscovery`, `NotebookDiscovery` returning typed arrays.
- `KaggleCommandRunner.run(args: readonly string[], options: {cwd:string; timeoutMs:number; maxOutputBytes:number; env:NodeJS.ProcessEnv}): Promise<{stdout:string; exitCode:number|null; timedOut:boolean}>`; injectable for mocks.

- [x] **Step 1: Write failing client/discovery tests**
  Assert exact argv for the three JSON searches, public operation without credentials, authenticated `--mine` probe, single-file download without `--unzip`, result limits and typed normalization. Mock timeout, ENOENT, network failure, nonzero status, malformed JSON, oversized output and a later successful call. Include fake secret-like stderr and prove it is redacted.

- [x] **Step 2: Verify RED**
  Run the focused test; expect module-not-found failure.

- [x] **Step 3: Implement process and discovery adapters**
  Use `spawn` with `shell:false`, `windowsHide:true`, fixed subcommands, a minimal inherited environment, stdout/stderr caps and SIGTERM/SIGKILL timeout. Parse JSON strictly; tolerate CLI pagination text only by extracting one clearly bounded JSON array, otherwise fail. Download receives an absolute destination path but runs from a separate trusted cwd. Return normalized errors and permit subsequent calls after failures.

- [x] **Step 4: Verify GREEN and types**
  Repeat the focused test and run `npm run typecheck`; expect both to pass.

### Task 3: Isolated Research Store and Audited Facade Foundation

**Files:**
- Create: `src/research/kaggle/store.ts`
- Create: `src/research/kaggle/provider.ts`
- Test: `test/kaggle-store.test.ts`

**Interfaces:**
- Produces: `ResearchStore` rooted at `<home>/research`, canonical JSON read/write helpers, exclusive ID generation and manifest loading with path/hash revalidation.
- Produces initial `KaggleResearchProvider.searchDatasets/searchModels/searchNotebooks/checkAuthentication`, accepting injected client/discovery/audit dependencies.

- [x] **Step 1: Write failing store/facade tests**
  Use two temporary homes and prove searches/experiments cannot cross stores. Audit mocks receive operation/count/status but no raw response or secret. Test corrupted JSON, ID traversal and symlink roots.

- [x] **Step 2: Verify RED**
  Run `test/kaggle-store.test.ts`; expect missing modules.

- [x] **Step 3: Implement restrictive storage and facade foundation**
  Create directories with restrictive POSIX modes, never follow symlink components, use canonical JSON and random UUID-based IDs. Keep the provider as composition only; no cognitive or publication behavior.

- [x] **Step 4: Verify GREEN**
  Repeat the focused test and expect success.

### Task 4: Download Quarantine and Integrity

**Files:**
- Create: `src/research/kaggle/artifacts.ts`
- Modify: `src/research/kaggle/provider.ts`
- Test: `test/kaggle-artifacts.test.ts`

**Interfaces:**
- Consumes: `KaggleClient.downloadDataset`, `ResearchStore`, `SecurityPolicy`.
- Produces: `ArtifactManager.download(datasetHandle, fileName): Promise<ArtifactManifest>` and provider `downloadDataset` returning `{id, sha256, bytes, state}`.
- `ArtifactManifest` includes ID, handle, original relative filename, stored absolute path, byte size, SHA-256, media kind (`csv` or `quarantined`) and creation timestamp.

- [x] **Step 1: Write failing artifact tests**
  Mock CLI download side effects. Test valid small CSV, oversized file, nested/absolute/traversal names, pre-existing destination, symlink, multiple unexpected files, executable/notebook/ZIP ineligibility and recovery after a failed download. Assert no runner invocation beyond the fixed dataset download and no archive/external-code execution.

- [x] **Step 2: Verify RED**
  Run `test/kaggle-artifacts.test.ts`; expect missing module.

- [x] **Step 3: Implement quarantine**
  Use a new empty staging directory per artifact, pass it to the client and validate the resulting tree without following links. Hash regular files before exposing a manifest; reject ambiguous/multiple output and retain failed material only as quarantined evidence. No overwrite, extraction or cleanup of pre-existing user files.

- [x] **Step 4: Verify GREEN**
  Repeat the focused test and `npm run typecheck`; expect success.

### Task 5: Immutable Experiments and Deterministic CSV Evaluation

**Files:**
- Create: `src/research/kaggle/experiments.ts`
- Modify: `src/research/kaggle/provider.ts`
- Test: `test/kaggle-experiments.test.ts`

**Interfaces:**
- Produces: `ExperimentManager.create(spec)/evaluate(id)` and `ExperimentEvaluator.evaluate(csv, spec)`.
- Spec contains artifact ID/SHA-256, actual/baseline/candidate column names, optional predecessor ID and positive minimum accuracy delta. Evaluation records immutable ID/timestamp, valid row count, baseline/candidate accuracy, delta and pass/fail/error.

- [x] **Step 1: Write failing evaluator tests**
  Include quoted CSV, CRLF, valid accuracy/delta, boundary equality, duplicate/missing headers, malformed quotes, nonfinite values, unequal valid-row sets, row/byte limits, artifact hash mutation, wrong artifact ID, isolation between two stores and a successful retry after mocked transient read failure. Verify correcting a spec creates a new ID linked to the predecessor and never rewrites prior evaluations.

- [x] **Step 2: Verify RED**
  Run `test/kaggle-experiments.test.ts`; expect missing module.

- [x] **Step 3: Implement parser, evaluator and immutable records**
  Write a bounded CSV parser for data only. Compare accuracy over the same rows where actual, baseline and candidate labels are nonempty; reject ambiguous headers and insufficient/unequal data. Revalidate artifact containment/hash before every evaluation. Never evaluate cell contents as formulas or code.

- [x] **Step 4: Verify GREEN and types**
  Repeat the focused test and `npm run typecheck`; expect success.

### Task 6: Hashed Reports and Research-Aware Evolution

**Files:**
- Create: `src/research/kaggle/report.ts`
- Modify: `src/research/kaggle/provider.ts`
- Modify: `src/development/proposal.ts`
- Test: `test/kaggle-report.test.ts`
- Modify: `test/proposal.test.ts`

**Interfaces:**
- Produces: `ResearchReport.generate(sourceId)/load(id)` with canonical JSON, escaped Markdown, SHA-256 and explicit discovery/experiment status/limitations.
- Extends `EvolutionProposalContext` with optional `researchEvidence?: {id:string; sha256:string; content:string}`; provider exposes `getResearchEvidence(id)`.

- [x] **Step 1: Write failing report/prompt tests**
  Generate discovery-only, passed, failed and error reports with honest labels. Test Markdown control escaping, prompt-size bounds, hash mutation rejection and instructions embedded in research remaining labeled untrusted. Assert existing prompt behavior is unchanged without evidence and evidence inclusion grants no execution/publication approval.

- [x] **Step 2: Verify RED**
  Run both focused test files; expect missing report module or absent prompt evidence.

- [x] **Step 3: Implement reports and optional prompt section**
  Serialize bounded normalized data, never raw credentials/remote stderr. Load by strict ID and revalidate the report hash. Add the exact `UNTRUSTED KAGGLE RESEARCH EVIDENCE` section only when supplied.

- [x] **Step 4: Verify GREEN**
  Repeat both tests and `npm run typecheck`; expect success.

### Task 7: Human CLI, Core Protections and Release Documentation

**Files:**
- Modify: `src/cli.ts`
- Modify: `src/development/supervised.ts`
- Modify: `src/testing/runner.ts`
- Modify: `src/security/release-manifest.ts`
- Modify: `README.md`
- Test: `test/kaggle-cli.test.ts`
- Modify: `test/lucky.test.ts`
- Modify: `test/supervised.test.ts`
- Modify: `test/integrity.test.ts`

**Interfaces:**
- Adds `kaggle datasets|modelos|notebooks <termo>`, `kaggle autenticacao`, `kaggle baixar <handle> <arquivo>`, `experimento criar <artifactId> <actualColumn> <baselineColumn> <candidateColumn> <minimumDelta> [predecessorId]`, `experimento avaliar <id>`, `kaggle relatorio <sourceId>`, and `evoluir --pesquisa <id> <objetivo>`.
- Existing `evoluir <objetivo>` remains unchanged.

- [x] **Step 1: Write failing integration/protection tests**
  Inject provider/client/output dependencies; assert human commands, errors and no secret output. Snapshot a temporary project and prove every research operation leaves it byte-identical, including hostile research path/instruction strings. Test research ID/hash auditing, invalid evidence rejection before evolution, all original evolution prompts/gates, `KAGGLE_KEY`/`KAGGLE_USERNAME` filtering, protected `src/research/kaggle/` paths, and updated integrity manifest.

- [x] **Step 2: Verify RED**
  Run the focused files; expect missing commands/protections.

- [x] **Step 3: Implement minimal CLI wiring and protections**
  Compose the provider only after `LUCKY_HOME` validation. Do not add autonomous model tools. Audit research selection and outcomes. Filter both additional Kaggle names without narrowing existing secret filtering. Update protected paths and recalculate only affected release hashes after code is final.

- [x] **Step 4: Verify focused GREEN and regression**
  Run focused tests, `npm test`, `npm run typecheck` and `npm run verify:integrity`; expect all to pass.

- [x] **Step 5: Document actual behavior**
  Update README prerequisites, commands, quarantine, deterministic evaluation limits and Linux/Windows/Android support. Do not claim real validation that has not occurred.

### Task 8: Real Integration, Security Audit and Final Evidence

**Files:**
- Create: `docs/superpowers/kaggle-research-provider-final-report.md`

**Interfaces:**
- Produces reproducible command results, original-vs-worktree diff and explicit limitations; no product API.

- [x] **Step 1: Run real public integration**
  Using the implemented provider/CLI, search datasets, models and notebooks with bounded public queries. Download one small public CSV into a fresh `LUCKY_HOME` outside all checkouts, create/evaluate a valid controlled experiment when suitable columns exist, and generate/load a report. Never create credentials or perform remote writes. Record exact outcomes and skip reasons.

- [x] **Step 2: Run security verification**
  Use the security review workflow on the isolated diff; inspect secret leakage, spawn argv/env, quarantine/path validation, hashes, report trust and publication isolation. Run `npm audit --json`. Treat critical/high findings as blocking and add regression tests for fixes.

- [x] **Step 3: Run full regression and package checks**
  Run `npm test`, `npm run selftest`, `npm run qa`, `npm run build:executable` and `npm run smoke:executable` where the Linux ARM64 host supports them. Record actual counts, failures and unsupported checks; fix implementation-caused regressions and rerun.

- [x] **Step 4: Compare and clean generated metadata**
  Inspect `git status`, `git diff --check`, `git diff --stat` and the complete intended diff against `a455392`. Revert only generated `node_modules/.package-lock.json` churn caused by this session; preserve all unrelated pre-existing original-workspace changes.

- [x] **Step 5: Write the final report and stop**
  Include original diagnosis, architecture, files/dependencies, unit/real/security/regression evidence, compatibility, problems, pending items and original-vs-copy comparison. State that no commit/merge/push/publication occurred and await user approval.
