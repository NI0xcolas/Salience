# Salience guide

[Back to the quickstart](../README.md) · [Connect agents](#connect-agents) · [File checks](#set-file-checks-and-compare-runs) · [Drafts](#review-a-patch-or-resume-a-draft) · [Memory](#share-project-memory-with-a-run) · [Automations](#schedule-checks-and-reviews) · [Terminal bridge](#send-a-handoff) · [Privacy](#scope-and-privacy)

## Review the workspace

Start with **Argus** to see which decisions need attention. Choose **Handle** for a fresh assessment of a recorded result. Use **Ask Argus** to inspect the available evidence. These actions use local records and start no provider. Open the run to answer a worker or record a verdict. **Dismiss** hides an alert in this browser and **Restore** puts it back. Changing the evaluation or review brings it back automatically. The original run and its decision remain available.

In **Team → Edit departments**, choose your own department names. Labels are stored in this browser across projects. The bars count eval outcomes and the median uses only measured durations. Use the project filter to narrow **Team**, **Performance**, **Evals** and **Argus** to one folder. A runner’s previous assignments describe its recorded work. Opening a report does not give another worker the assignment. Timings describe the runs captured by this workspace. Overlapping durations can add up to more than wall time.

![First launch with the local inspector available and no provider connected](inbox.png)

## Connect agents

Local checks work without any agent. Install the native command-line tool for each provider you want to use, sign in from your terminal, then choose **Settings → Refresh connections**. Restart Salience if your terminal PATH changed. A desktop editor alone does not supply the required CLI.

| Agent | Install | Sign in | Check |
| --- | --- | --- | --- |
| Codex | [Codex CLI](https://github.com/openai/codex) | `codex login` | `codex login status` |
| Claude Code | [Claude Code 2.1.248 or later](https://code.claude.com/docs/en/setup) | `claude auth login` | `claude auth status` |
| Google Antigravity | [Antigravity CLI](https://antigravity.google/docs/install/?tab=cli) | `agy login` | `agy login --status` |

Salience uses saved CLI logins. If the executable is outside your PATH, set `SALIENCE_CODEX_BIN`, `SALIENCE_CLAUDE_BIN`, or `SALIENCE_AGY_BIN` to its absolute path before starting Salience. On Windows, use an executable ending in `.exe`. Only run trusted installations. Settings shows the command to use for a private installation in `.orbit/cli`. Provider executables are distributed separately.

Antigravity uses a Gemini model listed by `agy models`. Salience picks the first available Gemini family and prefers medium effort when listed. To choose a particular model, set `SALIENCE_AGY_MODEL` to its exact Gemini slug and restart. The selected model appears on the confirmation line. Salience never substitutes a different provider after a failure.

## Compare agents

**Shared spaces → Compare agents** queues two reviews together. Each uses its own allowance. They run in parallel when two workers are free. The first copy fixes the source fingerprint. If the project changes before the second copy is ready, Salience stops the mismatched review before sending its prompt. Optional memory matches are selected once for both runs.

Open **Compare answers** to inspect reports, citations, and verdicts. Change the selectors to revisit earlier runs. **Same source** means the eligible starting files matched. A draft may have edited its own copy since then. A missing line citation is a prompt to check the evidence yourself.

To get a second opinion after a single review, select **Open space → Ask another agent independently**. The second agent receives the original assignment and file rules without the prior answer or memory. **Ask about both** instead shares excerpts from the selected two reports. **Follow up** uses just one. Resolve any pending question in **Overview** first.

A shared space is local to this installation. Agents exchange only the selected handoff context and any draft you choose to restore. Their provider chat histories and credentials stay separate. You can see the excerpt before sending it across providers. If it changes, preview it again.

## Set file checks and compare runs

Use up to 12 rules, one per line, with paths relative to the project root. Supported operations are `exists`, `contains`, and `excludes`. Text matches are literal and case sensitive. A missing file fails even an exclusion.

```text
README.md | exists
server.mjs | contains | createServer
public/app.js | excludes | debugOnly
```

The verifier checks the copy independently of the agent’s report. Syntax checks cover `.js`, `.mjs`, `.cjs`, and `.json`. Run your own tests for behavior and types. Run history groups local checks by project, automation, and rules. Model comparisons also account for instructions and context.

## Review a patch or resume a draft

The timeline records progress and decisions. Continuing opens a fresh session with the previous run’s assignment, checkpoint, findings, and decision. Interrupted runs wait for you to restart them.

Drafts attempt a checkpoint every minute and on an orderly stop. A checkpoint passes workspace and syntax checks. Your custom acceptance checks still run at completion. An abrupt exit may lose work since the last saved checkpoint. A failed final check withholds the patch. A draft can change up to 100 files, with a maximum patch size of 512 KiB.

Use **View patch** to inspect or download the diff. Install Git if you want to restore a saved patch. **Continue draft** can restore a saved patch into a new copy if the source fingerprint still matches. Otherwise, leave restoration off and start from the current source. Review and test the patch in a separate checkout before integrating it.

## Share project memory with a run

Open **Memory → Save a fact**. Give the fact a short title and describe one project convention. For example, record which file lists the full dataset and which file contains a sample. Search also finds prior reports, evidence and decisions within the same project. **Forget** removes a saved fact from future searches. Earlier reports and exports retain their contents.

Select **Include up to five matching facts and reports** on a new agent run to include excerpts from up to five matches. The run records the selected sources. Private notes, decision comments and review reasons stay out of the memory index. Never put credentials in facts, assignments or evidence.

## Schedule checks and reviews

1. Open **Automations → New automation**. Choose local integrity checks or a read-only agent review. Drafts always need a manual launch.
2. Choose a source change or an interval of 15 minutes, one hour, six hours, or one day. A change trigger needs a manual scan or **Source watch** against an accepted baseline. The job reads a new copy when it starts. A scan can precede further edits.
3. Set a limit of 1–100 local runs or 1–10 model runs. Confirm the model budget if prompted, then click **Enable automation**. This caps the number of runs. Token use and monetary cost can vary.
4. Check the last run, pause or remove a rule from **Automations**. Cancellation withdraws queued work. Stop an active run separately.

The scheduler checks about once a minute while the server runs. An overdue schedule can run once on restart. Repeated triggers coalesce while a run is busy. An open decision holds the next run. A failure or interruption pauses the rule for review. Automations check the provider and CLI sign-in method before launch. A change in sign-in method or selected Gemini model requires reconfirmation. This check cannot distinguish accounts using the same method.

## Send a handoff

While the server is running, use the bridge from the repository root to inspect the inbox or send findings from another tool.

```sh
node bridge.mjs projects
node bridge.mjs inbox
node bridge.mjs read SAL-001
node bridge.mjs search 1 baseline
```

To create a run, pipe JSON to `node bridge.mjs post`. This PowerShell example asks for a decision on project 1.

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

Use the project ID from `projects`. Reusing a request ID returns the original run. The bridge can read records and post handoffs. Decisions and model launches stay in the app.

## Scope and privacy

Use trusted projects and trusted CLI profiles. Workers have separate directories on the same computer. Each provider can receive eligible content and selected context. A model run has a 20-minute time limit. CLI policies and account settings still apply. Do not assume a separate virtual machine or a guarantee against all host access.

- Codex requests read-only or workspace-write access with web search and command network access disabled.
- [Claude Code](https://code.claude.com/docs/en/cli-reference) uses restricted mode, an explicit file tool list, and structured output.
- [Antigravity](https://antigravity.google/docs/cli/headless/) uses a separate CLI session, a pinned Gemini model, and session permission rules that deny commands, MCP, and URL tools. Review sessions also deny writes. Use a trusted profile and review your global hooks before use.

Eligible source files are at most 1 MiB each, with limits of 64 MiB total, 15,000 entries and 24 directory levels. Hidden entries, links, dependencies, generated files and known data or credential paths are excluded. See [the inventory rules](../lib/inventory.mjs) for extensions and exclusions. File filtering cannot detect all secrets. Use a reviewed checkout and inspect the scan evidence before enabling model work. A filtered source copy may lack dependencies or datasets.

Keep Salience in a real local folder. Linked folders are unsupported. To block a sibling project, enter its exact folder name on a line in `.salienceignore` in the app directory. Parallel workers controls simultaneous runs across projects. Auto estimates capacity at startup using half the available CPU threads and 2 GiB of total memory per slot, taking the smaller estimate with a minimum of one. Custom accepts a positive whole number. A saved count stays in effect until changed. The queue accepts up to eight more jobs than the chosen concurrency, with room for at least twelve total. Provider quotas and machine resources still apply.

## Local data

Salience listens on the loopback interface without user accounts. Other processes on the same computer can access it. Keep the port private.

The unencrypted SQLite database lives in `.orbit/orbit.sqlite` under the app folder. Stop the server before backing up the whole `.orbit/` directory. Archiving keeps the record. Exports can include file paths, hashes, private notes and decisions. Check exports and patches before sharing them. Worker copies live temporarily in `.orbit/workers`. The service cleans up recognized abandoned workers at startup. Back up `.orbit` before upgrading. On first launch, version 0.4 indexes existing records locally for search.

## Run the tests

Set `SALIENCE_TEST_SCRATCH` to an existing, writable local directory. This PowerShell example creates an ignored folder for the fixtures.

```powershell
$env:SALIENCE_TEST_SCRATCH = (New-Item -ItemType Directory -Force -Path .salience-test).FullName
node --disable-warning=ExperimentalWarning --test test/*.test.mjs
```

The tests use disposable project files and simulated CLI events. They make no model requests.
