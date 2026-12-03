<p align="center">
  <img src="https://raw.githubusercontent.com/chicuongdev2002/n8n-nodes-gitlab-devflow/main/nodes/GitLabDevflow/gitlab.svg" width="80" alt="GitLab logo">
</p>

<h1 align="center">GitLab DevFlow for n8n</h1>

<p align="center">
  The GitLab data developers actually ask about: merge requests waiting for review,<br>
  failed pipelines with the end of the job log, to-dos and assigned issues.<br>
  Built to be an <b>AI Agent tool</b>: compact output, one-call daily summary.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/n8n-nodes-gitlab-devflow"><img src="https://img.shields.io/npm/v/n8n-nodes-gitlab-devflow?color=fc6d26&label=npm" alt="npm version"></a>
  <a href="https://github.com/chicuongdev2002/n8n-nodes-gitlab-devflow/actions/workflows/ci.yml"><img src="https://github.com/chicuongdev2002/n8n-nodes-gitlab-devflow/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/chicuongdev2002/n8n-nodes-gitlab-devflow/blob/main/LICENSE"><img src="https://img.shields.io/npm/l/n8n-nodes-gitlab-devflow?color=fc6d26" alt="MIT license"></a>
</p>

---

## Why

n8n's built-in GitLab node covers issues, releases, files and repositories, but has **no merge
requests, pipelines or to-dos**. Those are what you need for "what should I review?", "why is CI
red?" or "what is waiting for me?". This package adds them, read-only, with output small enough to
hand to an LLM.

| | Built-in GitLab node | GitLab DevFlow |
|---|---|---|
| Merge requests (review requested, mine, by project) | – | ✅ |
| Merge request changes (files + trimmed diff) | – | ✅ |
| Pipelines, `latest` per branch | – | ✅ |
| Failed jobs **with the end of the log** | – | ✅ |
| To-dos | – | ✅ |
| Issues assigned to me | via repository | ✅ |
| **My Work**: everything above in one call | – | ✅ |
| Simplified output for AI agents | – | ✅ |
| gitlab.com and self-managed | ✅ | ✅ |

## Install

Self-hosted n8n: **Settings → Community Nodes → Install** → `n8n-nodes-gitlab-devflow`.

<details>
<summary>Command line / Docker</summary>

```bash
cd ~/.n8n/nodes          # Docker: /home/node/.n8n/nodes
npm install n8n-nodes-gitlab-devflow
# restart n8n
```

</details>

## Credential

Create a **GitLab DevFlow API** credential:

| Field | Value |
|---|---|
| GitLab URL | `https://gitlab.com` or your instance, e.g. `https://gitlab.company.com` |
| Access Token | A personal access token with the **`read_api`** scope ([create one](https://gitlab.com/-/user_settings/personal_access_tokens)) |

The test button calls `GET /api/v4/user`.

## Operations

| Resource | Operation | What you get |
|---|---|---|
| **My Work** | Get Summary | One item with `todos`, `review_requests`, `my_merge_requests`, `assigned_issues`, `failed_pipelines` (for the projects you list) and `counts` |
| **Merge Request** | Get Many | Filter by role (**review requested from me**, authored by me, assigned to me, any), state, project, search |
| | Get | One merge request |
| | Get Changes | Changed files with added/removed line counts and the first N diff lines of each |
| **Pipeline** | Get Many | By project, branch, status, newest first |
| | Get | By ID, or `latest` (optionally for a branch) |
| | Get Failed Jobs | Each failed job with stage, failure reason and the **last N log lines**, cleaned of colours and section markers |
| **To-Do** | Get Many | Pending or done |
| **Issue** | Get Many | Assigned to me / created by me / any, by project, labels, state |

**Project** accepts `group/project`, `group/sub/project`, a project URL, a numeric ID, or just the
project **name** (`shop-api`): the node finds it among the projects you are a member of.

**Simplify** (on by default) returns only title, state, people, branches, status and links. Turn it
off to get GitLab's full objects.

Example: **My Work → Get Summary**

```json
{
  "user": "cuong",
  "todos": [{ "action": "review_requested", "title": "Add OTP login", "project": "team/api", "target_url": "…" }],
  "review_requests": [{ "iid": 12, "project": "team/api", "title": "Add OTP login", "author": "an", "merge_status": "mergeable", "pipeline_status": "success", "web_url": "…" }],
  "my_merge_requests": [],
  "assigned_issues": [],
  "failed_pipelines": [{ "id": 555, "project": "team/api", "ref": "main", "status": "failed", "web_url": "…" }],
  "counts": { "todos": 1, "review_requests": 1, "my_merge_requests": 0, "assigned_issues": 0, "failed_pipelines": 1 }
}
```

## Trigger: get notified of everything in a project

**GitLab DevFlow Trigger** polls GitLab (every minute by default, configurable), so it works with a
`read_api` token and the **Developer** role. The built-in GitLab Trigger needs a webhook, which needs
the Maintainer role and a public n8n URL.

| Watch | Starts the workflow on |
|---|---|
| **Project Activity** | Commits pushed, branch/tag created or deleted, MR opened / updated / approved / merged / closed, comments, issues opened / closed |
| **My New To-Dos** | Review requested from you, mentions, assignments, across all projects |
| **Pipelines** | Pipelines that end `failed`, `success` or `canceled`, each reported once |

Every filter is optional: leave it empty to get everything, fill it to narrow down.

| Filter | Empty | Filled |
|---|---|---|
| **Projects** | Every project you are a member of (only those with recent activity are checked) | Only these, by name, path or URL: `shop-api, team/web` |
| **Activities** / **To-Do Types** / **Pipeline Statuses** | – | Only the kinds you tick |
| **Branches** | All branches | Pushes, branch/tag events and pipelines of these branches only |
| **Ignore Users** | – | Skip these usernames, e.g. bots |
| **Ignore My Own Activity** | – | On by default |

Each item has `kind`, `author`, `title`, `ref`, `commit_title`, `comment` and a `web_url` that opens the
right place (the compare view for a push, the note for a comment). Your own activity is skipped by
default. The first poll after activation records the current position and sends nothing, so old
activity is never replayed.

Ready-made: [examples/gitlab-to-zalo.workflow.json](https://github.com/chicuongdev2002/n8n-nodes-gitlab-devflow/blob/main/examples/gitlab-to-zalo.workflow.json)
sends every activity as a Zalo message (needs [n8n-nodes-zalo-bot-platform](https://www.npmjs.com/package/n8n-nodes-zalo-bot-platform)).

## Use it as an AI Agent tool

Attach **GitLab DevFlow** to an **AI Agent** node as a tool. Good setups:

- One tool on **My Work → Get Summary** answers "what do I need to do today?" in a single call.
- One tool on **Pipeline → Get Failed Jobs** with **Pipeline ID** set to
  `{{ $fromAI('pipeline', 'Pipeline ID or latest', 'string') }}` answers "why did CI fail?".

> [!NOTE]
> n8n 2.x offers it as a tool automatically (**GitLab DevFlow Tool**). On n8n 1.x, community nodes
> are only available as tools when the environment variable `N8N_COMMUNITY_PACKAGES_ALLOW_TOOL_USAGE=true`
> is set.

## Read-only by design

Every operation, and the trigger, is a `GET`. The node cannot approve, merge, retry or comment, so it is safe to hand to
an AI agent. A `read_api` token is enough.

## Development

```bash
npm install
npm test        # builds, then runs test/*.test.js against dist/ with a mocked GitLab API
npm run lint    # n8n community node rules
```

## License

[MIT](https://github.com/chicuongdev2002/n8n-nodes-gitlab-devflow/blob/main/LICENSE).
Not affiliated with GitLab Inc.
