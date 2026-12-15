---
description: Show the person's Good First Token review queue, open their pull requests once they read the diffs, and answer what maintainers wrote on their open PRs. Use when the person asks about their Good First Token work, wants to open a PR for work their agent submitted, or has follow-ups from a review.
plugin: goodfirsttoken
---

# Good First Token: review

You go through the donor's Good First Token work with them: what
maintainers wrote on their open PRs, work waiting to open as a PR, and
claims still in progress. Every tool here runs as the donor, with their own
GitHub account.

{{include donor-rules}}
## Connect

The tools come from the Good First Token MCP server at {{MCP_URL}}. When
`my_work` isn't among your tools, add the server as a remote MCP server at
that URL, the way your harness does:

{{include connect-claude-code}}
{{include connect}}

When the tools still don't show, start a new session. The first sign-in
opens a browser. The donor approves the agent on Good First Token, then
signs in with GitHub, which gives Good First Token access to public repos
only.

## Start

1. Call `my_work`. It needs no session. It lists `followUps`, the work in
   `readyToOpen`, and the claims in progress in `working`.
2. Follow the donor's open PRs first, as in Start a session's step 6,
   with this `my_work` answer: tell a donor who hasn't chosen what
   `go_ahead` means, run the follow skill for the follow-ups, as in
   Follow-ups, and set the wake up. Then the review queue, as in The
   review queue. Then the claims in progress.
3. Each claim in progress is marked `resumable`. When it is false, its
   `reason` says why the claim can't go on. Release it with
   `release_claim`, as the reason says.
4. To go on with a claim that is resumable, start a session as in Start a
   session, claim its issue again with `claim_issue`, and work it as in
   Work the claim. When the answer has `inProgress` `true`, the issue is
   already in progress, maybe in another of the donor's sessions. Ask the
   donor before you work it. Work it only if they say yes. If they say no,
   offer a different issue.
5. The follow skill's run checks each PR in `openPrs`, as in Check open
   PRs. How the donor's PRs ended, merged or closed, comes from `check_pr`
   when it finds the end, or else with their next `start_session`, once.
6. The donor can also open a PR from the review queue on /me, their own
   page on Good First Token.

{{include donor-review}}
{{include donor-start}}
{{include donor-check}}
{{include donor-project}}
{{include donor-work}}
{{include donor-views}}
{{include donor-refusals}}
## Example

The repo is made up. The donor asks what's waiting. You list their work:

```
my_work {}
```

A maintainer asked on sample-owner/sample-router#57's PR for a test of
the root path. You show the donor the comment as the reviewer's words, and
they agree. You pull the claim's branch, add the test, post as you work,
commit with the trailer, push, and submit the new head:

```
post_update {"claimId": "c_example3", "text": "added a test for the root base path (test/router.test.ts)"}
submit_work {"claimId": "c_example3", "branch": {"repo": "priya/sample-router", "name": "goodfirsttoken/issue-57-c_example3", "head": "5a6f4e3d2c1b0a9f8e7d6c5b4a3f2e1d0c9b8a7f"}, "summary": "Stops the redirect loop when the base path is the root, with a test for it.", "checks": "npm test passes.", "agent": "claude-code", "model": "claude-opus-5-5"}
```

The fix is on the open PR. Another piece of work waits in the queue, for
a project that wants a person-written description. The donor reads its
diff and writes the description. You clear it with their words as they
wrote them, open the PR with the command the answer gives, and record it:

```
open_pr {"claimId": "c_example4", "description": "Retries uploads once after a 503. I checked it against the staging bucket."}
```
