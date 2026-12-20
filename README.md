# Salience

Salience is a local inbox for agent reports, source changes and decisions. Open a mission to see what ran, inspect its evidence and record whether the result holds up.

![Salience inbox with a mission selected in the reading pane](docs/inbox.png)

## Start locally

Use **Node.js 24 or newer**. Salience uses built-in Node.js modules and SQLite. You can inspect files and review reports without installing packages or signing in to a model provider.

Place Salience in a local folder alongside the projects you want to inspect. On Windows, double-click **Open Salience.cmd**. From a terminal in the repository root, run

```sh
node --disable-warning=ExperimentalWarning server.mjs
```

Open [127.0.0.1:4317](http://127.0.0.1:4317/) and leave the terminal open. Closing a browser tab keeps the queue running. To shut down, finish or stop pending work and use **Settings → Stop server**.

## Compare your first project

1. **Connect a folder.** Salience starts with its own source tree. Use the plus button beside **Projects** to add a sibling folder. For example, if the app lives in `work/Salience`, enter `example` to connect `work/example`. Use a real local directory. Links and OneDrive paths are unsupported.
2. **Set a baseline.** Create a mission with **Local inspector**, choose the project and run the scan. Inspect the file list in **Evidence** before accepting the snapshot.
3. **Scan again.** Review added, modified and removed paths. You decide when to replace the baseline. Your source files stay untouched.

After accepting a baseline, you can enable **Source watch** in Settings. While the server runs, it checks roughly every 15 minutes and sends changes to the inbox. It waits for you to resolve the previous comparison and pauses on errors.

To keep a sibling folder out of the project picker, list its folder name on a line in `.salienceignore` in the app folder. The file stays local and supports exact names only.

### What each runner checks

| Runner | Scope | Limits |
| --- | --- | --- |
| Local inspector | Compares hashes of eligible source and documentation files. It never runs the project. | Skips files over 1 MiB, hidden entries, links and selected dependency, data and credential paths. Stops at 64 MiB total, 15,000 entries or 24 directory levels. |
| Codex CLI | Starts a new read-only review using an installed, signed-in CLI. Each review requires confirmation. | A review can send project context to the model provider and consume quota. The time limit is 20 minutes. |

Use trusted projects. File exclusions cannot identify all secrets. Jobs run one at a time, with up to 12 active or queued missions. After a restart, check the timeline of any interrupted job before retrying it.

## Evaluate a result

**Completed** means the runner finished. The **Eval** tab shows which checks passed and what remains unverified. A source comparison can establish that files match a baseline. It cannot establish that the code works.

For a report, read the assignment and evidence, resolve any open decision, then record a verdict and your reason. Passing a report requires attached evidence and explicit human review. The timeline retains earlier verdicts.

Open [Evals](http://127.0.0.1:4317/#evals) to compare runs within a project, including archived missions. Scans are grouped together. Codex reviews match by assignment and parent mission, handoffs by title. Select a run ID to inspect the underlying evidence.

## Send a handoff

While the server is running, use the bridge from the repository root to inspect the inbox or send findings from another tool.

```sh
node bridge.mjs projects
node bridge.mjs inbox
node bridge.mjs read SAL-001
```

To create a mission, pipe JSON to `node bridge.mjs post`. This PowerShell example asks for a decision on project 1.

```powershell
@'
{
  "project": 1,
  "title": "Review the release checklist",
  "brief": "Choose which check to run first.",
  "evidence": "The test suite covers stale approvals and recovery after a restart.",
  "question": "Which check should we repeat?",
  "options": ["Stale approval", "Restart recovery"],
  "requestId": "release-check-001"
}
'@ | node bridge.mjs post
```

Use the project ID from `projects`. Reusing a request ID returns the original mission. The bridge can read records and post handoffs. Decisions and model launches stay in the app.

## Local data

Salience listens on the loopback interface without user accounts. Other processes on the same computer can access it. Keep the port private.

The unencrypted SQLite database lives in `.orbit/orbit.sqlite` under the app folder. Stop the server before backing up the whole `.orbit/` directory. Archiving keeps the record. Exports can include file paths, hashes, private notes and decisions. Check exports before sharing them.

## Run the tests

Set `SALIENCE_TEST_SCRATCH` to an existing, writable local directory. This PowerShell example creates an ignored folder for the fixtures.

```powershell
$env:SALIENCE_TEST_SCRATCH = (New-Item -ItemType Directory -Force -Path .salience-test).FullName
node --disable-warning=ExperimentalWarning --test
```

The tests use disposable project files and simulated Codex events. They make no model requests.

## License

Salience uses the [Apache License 2.0](LICENSE). The bundled [Geist typeface](https://github.com/vercel/geist-font) is distributed under the [SIL Open Font License 1.1](public/OFL.txt).
