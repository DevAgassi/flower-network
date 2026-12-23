---
title: 'ADR-18: Editing documentation through pull requests'
module: architecture
kind: reference
audience: [developer]
---

# ADR-18: Editing documentation through pull requests

- **Status:** accepted
- **Date:** 2026-12-23
- **Feature:** ADM-05 ([#114](https://github.com/DevAgassi/flower-network/issues/114))

## Context

Documents live in the repository and change through pull requests ([How the documentation is organised](../README.md#decisions)). The admin shows them (ADM-04), but the people who notice a mistake in a guide have no GitHub account and do not know Git or Markdown formatting.

## Decision

1. The admin server opens the pull request itself, with one token of the network. Staff need no GitHub account. The API is not involved: it knows nothing about `docs/`, while the admin server already holds the documents, their parser and the audience rule.
2. The editor starts from the current file on `main`, not from the text bundled at the last deploy, and a save is refused when the file has changed since. Otherwise an edit made between a merge and a deploy would silently undo the merge.
3. Only the text can be edited. The frontmatter comes from `main`, so an edit cannot change who sees a document.
4. The branch name contains a hash of the document, its version and the new text. The same save, repeated or run twice at once, ends in the same pull request, without a table of requests.
5. The pull request does not say who proposed it, because the repository is public. The log of the admin server has the staff id with the number of the pull request.
6. The token is a fine-grained personal token limited to one repository. A GitHub App would avoid the yearly renewal but needs a private key, an installation and signed tokens for a handful of calls a week. The `DocsRepository` interface lets it be replaced.

## Consequences

- The text is public as soon as it is sent, before the review. The editor says so.
- The admin server holds a secret that can write to the repository. Protect `main` with a rule that requires a pull request, or a leaked token could push to it.
- The token expires. Then the editor answers "could not reach GitHub", and the log has `GitHub answered 401`.
- An accepted change appears in the admin after the next deploy.

Details: [Admin](../apps/admin.md#editing-documents).
