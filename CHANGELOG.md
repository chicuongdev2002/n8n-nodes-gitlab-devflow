# Changelog

## 0.2.1

Every filter is optional: leave it empty to get everything, fill it to narrow down.

- **GitLab DevFlow Trigger**
  - **Projects** is optional for every source: empty means every project you are a member of (only
    projects with recent activity are checked; a project that wakes up only reports what happened
    after the previous poll), filled means only those projects.
  - **Branches** for Project Activity (pushes and branch/tag events) and Pipelines (several branches).
  - **Ignore Users**, e.g. bots.
  - **To-Do Types** and **Projects** for My New To-Dos.
- **My Work** and **To-Do → Get Many** take an optional **Projects** filter. With it empty, My Work
  takes failed pipelines from your 20 most recently active projects.

## 0.2.0

- New **GitLab DevFlow Trigger**, a polling trigger that needs only a `read_api` token and the
  Developer role: no webhook, no Maintainer role, no public URL.
  - **Project Activity**: every activity in the projects (by name, path or URL): commits
    pushed, branches and tags created or deleted, merge requests opened, updated, approved, merged or
    closed, comments, issues opened or closed. Pick the kinds you want; your own activity is skipped
    by default. Each event comes with a link (compare view for pushes, the note for comments).
  - **My New To-Dos**: review requests, mentions and assignments for you across all projects.
  - **Pipelines**: pipelines that end failed, successful or canceled, reported once.
  - The first poll after activation only records the current position, so nothing old is replayed.
    A manual test shows the latest matching items.
- Example workflow [examples/gitlab-to-zalo.workflow.json](examples/gitlab-to-zalo.workflow.json):
  GitLab activity to Zalo messages, in Vietnamese.

## 0.1.1

- **Project by name.** Every Project field also accepts just the project name, e.g. `shop-api`. When
  GitLab does not know the value as a path, the node looks it up among the projects you are a member
  of and uses the exact match. Several equal matches give a clear error that lists them. This fixes
  AI agents passing a project name and getting nothing back.
- Each project is looked up once per execution.

## 0.1.0

First release. Read-only GitLab node for developer workflows, usable as an AI Agent tool.

- **My Work → Get Summary**: pending to-dos, merge requests waiting for your review, your open merge
  requests, issues assigned to you and recent failed pipelines of the projects you list, in one item.
- **Merge Request**: Get Many (review requested from me, authored by me, assigned to me, any), Get,
  Get Changes (files, added/removed counts, trimmed diff).
- **Pipeline**: Get Many, Get (by ID or `latest` per branch), Get Failed Jobs with the last lines of
  each job log, cleaned of ANSI colours and section markers.
- **To-Do**: Get Many. **Issue**: Get Many.
- **Simplify** output by default, so results stay small for LLMs.
- Credential **GitLab DevFlow API**: instance URL + access token (`read_api` is enough), for
  gitlab.com and self-managed GitLab.
