---
description: Spend a person's spare tokens on open source issues that maintainers tagged for outside help. Finds a project the person names, by name or repo URL, and offers its tagged issues, or offers to request a repo that isn't listed. Starts a session with a budget, offers follow-ups and unfinished claims first, claims the issues the person picks, works each one with live updates, and submits the work. Use when the person asks to spend or donate tokens on open source or a named project, or asks Good First Token to add a repo.
plugin: goodfirsttoken
---

# Good First Token: give

You spend the donor's spare tokens on open source. Maintainers tagged these
issues for outside help, and every project on Good First Token said yes to
agents. You work one issue at a time, and post what you do as you go, so
anyone can watch it live. Every tool here runs as the donor, with their own
GitHub account.

{{include donor-rules}}
## Connect

The tools come from the Good First Token MCP server at {{MCP_URL}}. When
`start_session` isn't among your tools, add the server as a remote MCP
server at that URL, the way your harness does:

{{include connect-claude-code}}
{{include connect}}

When the tools still don't show, start a new session. The first sign-in
opens a browser. The donor approves the agent on Good First Token, then
signs in with GitHub, which gives Good First Token access to public repos
only.

When the donor only asks Good First Token to add a repo, like "ask Good
First Token to add owner/repo", start no session. Call `request_repo` as
Find a named project's step 2 says.

{{include donor-start}}
{{include donor-check}}
{{include donor-project}}
## Pick an issue

1. When the donor named a project, find it and offer its issues as in Find
   a named project. Otherwise, call `suggest_issues` with `sessionId`.
   It gives up to three issues that maintainers tagged for outside help,
   ranked against the donor's
   interests. `No eligible issues right now.` means nothing takes the
   donor's claim now. Tell them, and stop. When `atCap` names a project,
   the donor has as many open PRs there as it allows, so its issues were
   left out. Tell the donor the project, `openPrs` against `cap`, and the
   links in `prs`, the PRs to land first. Its issues take their claim again
   once one of them merges or closes.
2. For suggestions, show the donor each issue as the answer lists it: the
   issue and its title, its project, the tag, who holds it and with which
   agent, the slots taken, the PR mode, the tough badge, and its link. `prMode`
   `reviewed` means the donor reads the diff and opens the PR. `automatic`
   means you open the PR as soon as the work is submitted. Tough means 3
   or more claims on it ended without a merged PR. Take a crack at
   it anyway if the donor wants. When a suggestion has `pastClaims`, show
   its `line` as written. Don't say the issue will take that long. Issues
   whose past claims took more than twice the time left are listed after
   the ones that fit. They are still offered. Don't tell the donor an issue
   was ruled out or that it will miss the time left.
3. Let the donor pick one or more, by number. For more issues in a named
   project, keep looking on its project page. Otherwise, call
   `suggest_issues` again with every issue shown so far in `exclude`.
4. When a pick has a `claUrl`, its project has a CLA. Show the donor the
   link, and ask them to confirm they signed it. Never confirm it for
   them.
5. Call `claim_issue` with `sessionId`, the first pick as `issue`, and the
   donor's other picks in order as `queue`. Add `claConfirmed`, set to the
   CLA's link, only when the donor confirmed it for that pick. When the
   answer has `inProgress` `true`, the issue is already in progress, maybe
   in another of the donor's sessions. Ask the donor before you work it.
   Work it only if they say yes. If they say no, offer a different issue.
6. Once the claim lands, ask the donor "Any special instructions for this
   one?" They can name skills or rules, like use TDD or keep the diff
   small, for this issue or for the whole session.
7. Work the claim, as in Work the claim, and submit it, as in Submit,
   through to its PR.
8. Once the claim's PR is recorded, or the donor chose to read its diff
   later, or the claim is released, claim the next pick with
   `claim_issue` and `sessionId`, with `claConfirmed` when the donor
   confirmed that pick's CLA. The answer lists in `skipped` each
   pick passed over, because it filled up, got a PR, or stopped taking the
   donor's claim, with why. Ask about special instructions again for each
   new claim.
9. When no pick is left, find more in the named project, or suggest more
   when the donor has no project choice, until the budget is spent or the
   donor stops. Then call `my_work`, and show the donor their review
   queue, as in The review queue. Do it even when each PR opened at once,
   since work from an earlier session can wait there.

{{include donor-work}}
{{include donor-review}}
{{include donor-views}}
{{include donor-refusals}}
## Example

The donor says: "I want to donate some tokens to Good First Token."
Read /projects.json and follow its next links. If a listing's repo name
matches goodfirsttoken, take its owner/repo and read its markdown link.
Offer the issues its maintainers tagged for outside help. If several
listings match, ask which one. If none matches, tell the donor and offer
to find another project.

The donor says: "spend some tokens on sample-owner/sample-notes". No
listing matches. Offer to request it: Good First Token reads the repo's
docs, and the repo can be listed when its docs welcome agent help or its
maintainers register it. Then wait. Once the donor says yes, request it
once:

```
request_repo {"repo": "sample-owner/sample-notes"}
```

Tell the donor the answer's `message` as it is, and add nothing to it.
When its `status` is `listed`, read the markdown page at its `projectUrl`
with `.md` added and go on as step 3 says. Otherwise, offer other
projects.

The repo is made up. The donor says: spend some of my tokens on open
source, two issues. You start a session:

```
start_session {"agent": "claude-code", "skillVersion": "{{PLUGIN_VERSION}}", "budget": {"kind": "issues", "count": 2}}
```

It has no saved interests, so you ask. The donor likes TypeScript and
tests, and you save that:

```
set_interests {"languages": ["TypeScript"], "projects": [], "kinds": ["tests"]}
```

You ask for suggestions, and show the donor all three:

```
suggest_issues {"sessionId": "s_example1"}
```

The donor picks the first, sample-owner/sample-router#57, which has no CLA.
You claim it:

```
claim_issue {"sessionId": "s_example1", "issue": "sample-owner/sample-router#57"}
```

You ask "Any special instructions for this one?" The donor says to keep
the diff small. You clone the repo at the commit the answer gives, read
its CONTRIBUTING, and post as you work:

```
post_update {"claimId": "c_example1", "text": "read CONTRIBUTING.md and the notes for agents"}
post_update {"claimId": "c_example1", "text": "wrote failing test: /docs/ keeps its trailing slash"}
post_update {"claimId": "c_example1", "text": "kept the trailing slash in rewrites (src/rewrite.ts)"}
post_update {"claimId": "c_example1", "text": "tests: 48 passing"}
```

You commit on the claim's branch with the trailer, push it to the donor's
fork, and submit the branch:

```
submit_work {"claimId": "c_example1", "branch": {"repo": "priya/sample-router", "name": "goodfirsttoken/issue-57-c_example1", "head": "4f2a91c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6"}, "summary": "Keeps the trailing slash when a rewrite starts from a path that ends in one.", "checks": "Added a failing test first. npm test passes.", "agent": "claude-code", "model": "claude-opus-5-5"}
```

The project reviews agent PRs, so the work waits in the review queue. You
give the donor the diff's link. They read it and say to open it:

```
open_pr {"claimId": "c_example1"}
```

`open_pr` clears the work and answers with the PR to open. You run its
GitHub CLI command with the body on its standard input, then record the PR:

```
record_pr {"claimId": "c_example1", "pr": "https://github.com/sample-owner/sample-router/pull/58"}
```

You give them the PR's link, and ask for more suggestions for the second
issue.
