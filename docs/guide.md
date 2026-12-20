# Salience guide

[Back to the quickstart](../README.md) · [File checks](#set-file-checks-and-compare-runs) · [Drafts](#review-a-patch-or-resume-a-draft) · [Memory](#share-project-memory-with-a-mission) · [Automations](#schedule-checks-and-reviews) · [Terminal bridge](#send-a-handoff) · [Privacy](#scope-and-privacy)

## Try a Codex review

Install the [Codex CLI](https://github.com/openai/codex), sign in, and restart Salience. Check **Settings → Codex CLI** for the detected version and login method. Model runs can send project content to the provider and use your allowance.

Choose **New mission → Codex review · read-only**. On the Salience project, try this assignment.

> Trace what happens when I pause an automation with a queued run. Cite the files and functions involved, identify a test that covers it, and flag any behavior you can’t verify by reading the source.

Confirm **Use my Codex allowance for this run** and click **Run review**. Check **Evidence** against the source before recording a verdict. To request edits instead, select **Codex draft · isolated edits** for a new mission.

## Set file checks and compare runs

Use up to 12 rules, one per line, with paths relative to the project root. Supported operations are `exists`, `contains`, and `excludes`. Text matches are literal and case sensitive. A missing file fails even an exclusion.

```text
README.md | exists
server.mjs | contains | createServer
public/app.js | excludes | debugOnly
```

The verifier checks the copy independently of Codex’s report. Syntax checks cover `.js`, `.mjs`, `.cjs`, and `.json`. Run your own tests for behavior and types. Run history groups local checks by project, automation, and rules. Model comparisons also account for instructions and context.

## Review a patch or resume a draft

The timeline records progress and decisions. Continuing opens a fresh session with the previous mission’s assignment, checkpoint, findings, and decision. Interrupted missions wait for you to restart them.

Drafts attempt a checkpoint every minute and on an orderly stop. A checkpoint passes workspace and syntax checks. Your custom acceptance checks still run at completion. An abrupt exit may lose work since the last saved checkpoint. A failed final check withholds the patch. A draft can change up to 100 files, with a maximum patch size of 512 KiB.

Use **View patch** to inspect or download the diff. Install Git if you want to restore a saved patch. **Continue draft** can restore a saved patch into a new copy if the source fingerprint still matches. Otherwise, leave restoration off and start from the current source. Review and test the patch in a separate checkout before integrating it.

## Share project memory with a mission

Open **Memory → Save a fact**. Give the fact a short title and describe one project convention. For example, record which file lists the full dataset and which file contains a sample. Search also finds prior reports, evidence and decisions within the same project. **Forget** removes a saved fact from future searches. Earlier reports and exports retain their contents.

Select **Include up to five matching facts and reports** on a new Codex mission to include excerpts from up to five matches. The mission records the selected sources. Private notes, decision comments and review reasons stay out of the memory index. Never put credentials in facts, assignments or evidence.

## Schedule checks and reviews

1. Open **Automations → New automation**. Choose local integrity checks or a read-only Codex review. Drafts always need a manual launch.
2. Choose a source change or an interval of 15 minutes, one hour, six hours, or one day. A change trigger needs a manual scan or **Source watch** against an accepted baseline. The job reads a new copy when it starts. A scan can precede further edits.
3. Set a limit of 1–100 local runs or 1–10 model runs. Confirm the model budget if prompted, then click **Enable automation**. This caps the number of runs. Token use and monetary cost can vary.
4. Check the last run, pause or remove a rule from **Automations**. Cancellation withdraws queued work. Stop an active mission separately.

The scheduler checks about once a minute while the server runs. An overdue schedule can run once on restart. Repeated triggers coalesce while a run is busy. An open decision holds the next run. A failure or interruption pauses the rule for review. Codex automations check the CLI sign-in method before launch. A switch between ChatGPT and API key requires reconfirmation. This check cannot distinguish accounts using the same method.

## Send a handoff

While the server is running, use the bridge from the repository root to inspect the inbox or send findings from another tool.

```sh
node bridge.mjs projects
node bridge.mjs inbox
node bridge.mjs read SAL-001
node bridge.mjs search 1 baseline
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

## Scope and privacy

Use trusted projects. File copies separate workers and protect the original checkout from routine edits. All workers share one computer. Salience requests Codex's read-only or workspace-write sandbox, disables web search and command network access, and instructs Codex to avoid builds, tests and external actions. The CLI still contacts the model provider and can send eligible content using your login. Each model run has a 20-minute limit.

Eligible source files are at most 1 MiB each, with limits of 64 MiB total, 15,000 entries and 24 directory levels. Hidden entries, links, dependencies, generated files and known data or credential paths are excluded. See [the inventory rules](../lib/inventory.mjs) for extensions and exclusions. File filtering cannot detect all secrets. Use a reviewed checkout and inspect the scan evidence before enabling model work. A filtered source copy may lack dependencies or datasets.

Keep Salience in a real local folder. Linked folders are unsupported. To block a sibling project, enter its exact folder name on a line in `.salienceignore` in the app directory. At most 12 missions can run or wait in the queue at once.

## Local data

Salience listens on the loopback interface without user accounts. Other processes on the same computer can access it. Keep the port private.

The unencrypted SQLite database lives in `.orbit/orbit.sqlite` under the app folder. Stop the server before backing up the whole `.orbit/` directory. Archiving keeps the record. Exports can include file paths, hashes, private notes and decisions. Check exports and patches before sharing them. Worker copies live temporarily in `.orbit/workers`. The service cleans up recognized abandoned workers at startup. Back up `.orbit` before upgrading. On first launch, version 0.4 indexes existing records locally for search.

## Run the tests

Set `SALIENCE_TEST_SCRATCH` to an existing, writable local directory. This PowerShell example creates an ignored folder for the fixtures.

```powershell
$env:SALIENCE_TEST_SCRATCH = (New-Item -ItemType Directory -Force -Path .salience-test).FullName
node --disable-warning=ExperimentalWarning --test test/*.test.mjs
```

The tests use disposable project files and simulated Codex events. They make no model requests.
