# Changelog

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
