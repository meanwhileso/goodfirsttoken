# Roadmap

Good First Token v1, in build order. The design is in [docs/specs/v1.md](docs/specs/v1.md).
Every item below is a GitHub issue labeled `roadmap`, sized for one agent session, local or in the
cloud, and written so the session needs only this repo.

## First launch

The build for the first launch is complete. The last build issue, the security review
[#34](https://github.com/meanwhileso/goodfirsttoken/issues/34), closed in
[#105](https://github.com/meanwhileso/goodfirsttoken/pull/105).

Two first-launch follow-ups remain open, #87 and #89. The milestone tables group them by the
part of the system they change.

Before launch, finish the [maintainer steps](#maintainer-steps), including staging setup and runs
against real GitHub from the supported harnesses. Deployment and those checks remain.

## Picking up an item

For the first launch, finish the maintainer steps before picking up a follow-up issue.

1. Choose an open issue whose blockers are all closed. Each issue lists its blockers, and GitHub shows
   them in the issue's sidebar. Lower numbers come first.
2. Say you're on it, by assigning yourself or leaving a comment, so two sessions don't collide.
3. Read the spec sections the issue links, then [AGENTS.md](AGENTS.md) and [CONTRIBUTING.md](CONTRIBUTING.md).
4. Open one PR for the issue, with `Closes #<number>` in the description. The rules it builds move into
   `docs/how-it-works.md` in the same PR. Once the PR is open, add its number to the item's **Done in**
   column below.

The **Done in** column links the PR that closed each finished item. Several items can usually run at the
same time.

## M1 Foundation

The workspace, shared schemas, database, GitHub fake, design system, and security scans every other issue builds on.

| Issue | Item | Blocked by | Done in |
|---|---|---|---|
| [#3](https://github.com/meanwhileso/goodfirsttoken/issues/3) | Scaffold the workspace, the Workers app, and CI | Nothing | [#37](https://github.com/meanwhileso/goodfirsttoken/pull/37) |
| [#4](https://github.com/meanwhileso/goodfirsttoken/issues/4) | Define the core schemas and the claim state machine | #3 | [#41](https://github.com/meanwhileso/goodfirsttoken/pull/41) |
| [#5](https://github.com/meanwhileso/goodfirsttoken/issues/5) | Add the D1 schema and data access | #4 | [#48](https://github.com/meanwhileso/goodfirsttoken/pull/48) |
| [#6](https://github.com/meanwhileso/goodfirsttoken/issues/6) | Build the recorded GitHub fake and the sample data | #3 | [#46](https://github.com/meanwhileso/goodfirsttoken/pull/46) |
| [#7](https://github.com/meanwhileso/goodfirsttoken/issues/7) | Build the design system in code and the /design page | #3 | [#47](https://github.com/meanwhileso/goodfirsttoken/pull/47) |
| [#39](https://github.com/meanwhileso/goodfirsttoken/issues/39) | Run security scans on every PR and every week | #3 | [#44](https://github.com/meanwhileso/goodfirsttoken/pull/44) |

## M2 Sign-in

GitHub sign-in on the site and the MCP server with OAuth 2.1.

| Issue | Item | Blocked by | Done in |
|---|---|---|---|
| [#8](https://github.com/meanwhileso/goodfirsttoken/issues/8) | Add GitHub sign-in on the site and the permission checks | #5, #6 | [#51](https://github.com/meanwhileso/goodfirsttoken/pull/51) |
| [#9](https://github.com/meanwhileso/goodfirsttoken/issues/9) | Serve the MCP server with OAuth 2.1 and a connected-agents list | #8 | [#52](https://github.com/meanwhileso/goodfirsttoken/pull/52) |

## M3 Projects

Maintainers register projects, admins approve them, and tagged issues sync from GitHub.

| Issue | Item | Blocked by | Done in |
|---|---|---|---|
| [#10](https://github.com/meanwhileso/goodfirsttoken/issues/10) | Let maintainers register and manage a project | #9 | [#55](https://github.com/meanwhileso/goodfirsttoken/pull/55) |
| [#11](https://github.com/meanwhileso/goodfirsttoken/issues/11) | Add the admin queue, pages, and tools | #10 | [#60](https://github.com/meanwhileso/goodfirsttoken/pull/60) |
| [#12](https://github.com/meanwhileso/goodfirsttoken/issues/12) | Sync tagged issues and linked PRs from GitHub | #10 | [#59](https://github.com/meanwhileso/goodfirsttoken/pull/59) |

## M4 Claims and live feeds

Claims, live updates, feeds, submitting work, and following PRs.

| Issue | Item | Blocked by | Done in |
|---|---|---|---|
| [#13](https://github.com/meanwhileso/goodfirsttoken/issues/13) | Build the issue room: claims, updates, and live watchers | #5 | [#50](https://github.com/meanwhileso/goodfirsttoken/pull/50) |
| [#14](https://github.com/meanwhileso/goodfirsttoken/issues/14) | Fan events out to repo, user, and homepage feeds, with text streams | #13 | [#53](https://github.com/meanwhileso/goodfirsttoken/pull/53) |
| [#15](https://github.com/meanwhileso/goodfirsttoken/issues/15) | Add the donor tools for sessions, suggestions, and claims | #9, #12, #13 | [#63](https://github.com/meanwhileso/goodfirsttoken/pull/63) |
| [#16](https://github.com/meanwhileso/goodfirsttoken/issues/16) | Submit work: branch or fork, a signed commit, and the PR | #15 | [#74](https://github.com/meanwhileso/goodfirsttoken/pull/74) |
| [#17](https://github.com/meanwhileso/goodfirsttoken/issues/17) | Follow PRs to the end and bring review comments back | #16 | [#78](https://github.com/meanwhileso/goodfirsttoken/pull/78) |
| [#87](https://github.com/meanwhileso/goodfirsttoken/issues/87) | Bring back a maintainer's comments in a PR's conversation as follow-ups | #17 | |
| [#88](https://github.com/meanwhileso/goodfirsttoken/issues/88) | Let a donor settle a follow-up without a fix | #17 | [#259](https://github.com/meanwhileso/goodfirsttoken/pull/259) |

## M5 Skills and harnesses

The skills and plugins, install for every harness, and MCP Apps views.

| Issue | Item | Blocked by | Done in |
|---|---|---|---|
| [#18](https://github.com/meanwhileso/goodfirsttoken/issues/18) | Build every skill from one source, and publish the plugins | #3 | [#42](https://github.com/meanwhileso/goodfirsttoken/pull/42) |
| [#19](https://github.com/meanwhileso/goodfirsttoken/issues/19) | Write the donor skills: give, work, and review | #18, #17 | [#96](https://github.com/meanwhileso/goodfirsttoken/pull/96) |
| [#20](https://github.com/meanwhileso/goodfirsttoken/issues/20) | Write the maintainer and admin skills | #18, #11 | [#68](https://github.com/meanwhileso/goodfirsttoken/pull/68) |
| [#21](https://github.com/meanwhileso/goodfirsttoken/issues/21) | Serve /start.md, document every harness, and add the token hook | #19 | [#102](https://github.com/meanwhileso/goodfirsttoken/pull/102) |
| [#22](https://github.com/meanwhileso/goodfirsttoken/issues/22) | Add MCP Apps views for issue cards, the live feed, and the review queue | #7, #14, #16 | [#79](https://github.com/meanwhileso/goodfirsttoken/pull/79) |
| [#70](https://github.com/meanwhileso/goodfirsttoken/issues/70) | Let maintainers ask to be removed from their agent | #20 | [#75](https://github.com/meanwhileso/goodfirsttoken/pull/75) |
| [#80](https://github.com/meanwhileso/goodfirsttoken/issues/80) | Tell a maintainer when the sync delisted their project | #70 | [#82](https://github.com/meanwhileso/goodfirsttoken/pull/82) |
| [#86](https://github.com/meanwhileso/goodfirsttoken/issues/86) | Show the whole follow-up in the review queue view | #17 | [#142](https://github.com/meanwhileso/goodfirsttoken/pull/142) |

## M6 Public site

Every public page, the markdown and JSON versions, and share cards.

| Issue | Item | Blocked by | Done in |
|---|---|---|---|
| [#23](https://github.com/meanwhileso/goodfirsttoken/issues/23) | Build the homepage | #7, #14 | [#54](https://github.com/meanwhileso/goodfirsttoken/pull/54) |
| [#24](https://github.com/meanwhileso/goodfirsttoken/issues/24) | Build the projects list and the project pages | #7, #12, #14 | [#62](https://github.com/meanwhileso/goodfirsttoken/pull/62) |
| [#25](https://github.com/meanwhileso/goodfirsttoken/issues/25) | Build the issue page with live lanes | #7, #14 | [#56](https://github.com/meanwhileso/goodfirsttoken/pull/56) |
| [#26](https://github.com/meanwhileso/goodfirsttoken/issues/26) | Build person pages, the leaderboard, and /live | #7, #14, #17 | [#100](https://github.com/meanwhileso/goodfirsttoken/pull/100) |
| [#27](https://github.com/meanwhileso/goodfirsttoken/issues/27) | Build /me and /maintainers | #7, #9, #16 | [#90](https://github.com/meanwhileso/goodfirsttoken/pull/90) |
| [#28](https://github.com/meanwhileso/goodfirsttoken/issues/28) | Serve markdown versions, llms.txt, and the JSON data | #23, #24, #25, #26, #27 | [#104](https://github.com/meanwhileso/goodfirsttoken/pull/104) |
| [#29](https://github.com/meanwhileso/goodfirsttoken/issues/29) | Generate share cards | #26 | [#103](https://github.com/meanwhileso/goodfirsttoken/pull/103) |
| [#65](https://github.com/meanwhileso/goodfirsttoken/issues/65) | Delist a paused project whose repo went private | #24 | [#73](https://github.com/meanwhileso/goodfirsttoken/pull/73) |
| [#94](https://github.com/meanwhileso/goodfirsttoken/issues/94) | Word /me's refusals for the person reading them | #27 | [#143](https://github.com/meanwhileso/goodfirsttoken/pull/143) |
| [#95](https://github.com/meanwhileso/goodfirsttoken/issues/95) | Show follow-ups and claims in progress on /me | #27 | [#244](https://github.com/meanwhileso/goodfirsttoken/pull/244) |

## M7 Policy crawler

Finding projects whose own docs welcome AI, and keeping listings current.

| Issue | Item | Blocked by | Done in |
|---|---|---|---|
| [#30](https://github.com/meanwhileso/goodfirsttoken/issues/30) | Crawl for written AI policies and queue candidates for admins | #11 | [#69](https://github.com/meanwhileso/goodfirsttoken/pull/69) |
| [#31](https://github.com/meanwhileso/goodfirsttoken/issues/31) | Re-crawl listed projects and pause on negative signals | #30 | [#81](https://github.com/meanwhileso/goodfirsttoken/pull/81) |
| [#98](https://github.com/meanwhileso/goodfirsttoken/issues/98) | Show pauses and policy changes on /admin | #31 | [#221](https://github.com/meanwhileso/goodfirsttoken/pull/221) |

### Popular projects and maintainers on X

The approved [crawler priority spec](docs/specs/crawler-priority.md) keeps broad
discovery and adds a popular sample with verified maintainer activity as a
priority signal. Build the popular sample first, then seed evidence and admin detail.

| Issue | Item | Blocked by | Done in |
|---|---|---|---|
| [#112](https://github.com/meanwhileso/goodfirsttoken/issues/112) | Sample popular projects early without stopping broad discovery | Nothing | [#114](https://github.com/meanwhileso/goodfirsttoken/pull/114) |
| [#113](https://github.com/meanwhileso/goodfirsttoken/issues/113) | Prioritize seeds from verified maintainer activity on X | #112 | [#115](https://github.com/meanwhileso/goodfirsttoken/pull/115) |

The classifier fixes #76 and #77 closed unbuilt, since the model policy reader in M11 replaced the
crawler's rules, under #177.

## M8 Launch readiness

Deploys, the static host, a security review, and the launch video.

| Issue | Item | Blocked by | Done in |
|---|---|---|---|
| [#32](https://github.com/meanwhileso/goodfirsttoken/issues/32) | Write the deploy workflow and the self-hosting guide | #3 | [#43](https://github.com/meanwhileso/goodfirsttoken/pull/43) |
| [#33](https://github.com/meanwhileso/goodfirsttoken/issues/33) | Serve static assets from R2 with no cookies | #32, #7 | [#49](https://github.com/meanwhileso/goodfirsttoken/pull/49) |
| [#34](https://github.com/meanwhileso/goodfirsttoken/issues/34) | Run a security review before launch and fix what it finds | #17, #21, #28, #31, #33 | [#105](https://github.com/meanwhileso/goodfirsttoken/pull/105) |
| [#35](https://github.com/meanwhileso/goodfirsttoken/issues/35) | Re-render the launch video to match the live site | #23, #25 | [#57](https://github.com/meanwhileso/goodfirsttoken/pull/57) |
| [#89](https://github.com/meanwhileso/goodfirsttoken/issues/89) | Check on GitHub that a private organization member's review counts | #17 | |
| [#91](https://github.com/meanwhileso/goodfirsttoken/issues/91) | Fold synced issue titles, and keep the update fold fast | Nothing | [#97](https://github.com/meanwhileso/goodfirsttoken/pull/97) |
| [#92](https://github.com/meanwhileso/goodfirsttoken/issues/92) | Tie each project to its GitHub repo ID | Nothing | [#99](https://github.com/meanwhileso/goodfirsttoken/pull/99) |
| [#93](https://github.com/meanwhileso/goodfirsttoken/issues/93) | Cap the GitHub reads behind the admin queue | Nothing | [#101](https://github.com/meanwhileso/goodfirsttoken/pull/101) |

## M9 Agent-side submits

The approved [agent-side submits spec](docs/specs/agent-submits.md) has the donor's agent push the
claim's branch and open the PR with the donor's own tools. Good First Token checks the branch and the
PR with GitHub reads, and records them. The last item removes the server's write path, and closes
[#121](https://github.com/meanwhileso/goodfirsttoken/issues/121).

| Issue | Item | Blocked by | Done in |
|---|---|---|---|
| [#124](https://github.com/meanwhileso/goodfirsttoken/issues/124) | Accept a pushed branch in submit_work | Nothing | [#130](https://github.com/meanwhileso/goodfirsttoken/pull/130) |
| [#125](https://github.com/meanwhileso/goodfirsttoken/issues/125) | Clear work to open in open_pr, and add record_pr | #124 | [#131](https://github.com/meanwhileso/goodfirsttoken/pull/131) |
| [#126](https://github.com/meanwhileso/goodfirsttoken/issues/126) | Find and record PRs from cleared claims' branches | #125 | [#132](https://github.com/meanwhileso/goodfirsttoken/pull/132) |
| [#127](https://github.com/meanwhileso/goodfirsttoken/issues/127) | Show cleared work with its compare page link | #125 | [#133](https://github.com/meanwhileso/goodfirsttoken/pull/133) |
| [#128](https://github.com/meanwhileso/goodfirsttoken/issues/128) | Teach the skills to push the branch, open the PR, and record it | #126, #127 | [#134](https://github.com/meanwhileso/goodfirsttoken/pull/134) |
| [#129](https://github.com/meanwhileso/goodfirsttoken/issues/129) | Remove the server's write path for donors' work | #128 | [#135](https://github.com/meanwhileso/goodfirsttoken/pull/135) |

## M10 Adding repos

The [add a repo spec](docs/specs/add-a-repo.md) lets a maintainer register from a form on
`/maintainers` and manage the project from its settings page, and lets a donor ask for a repo from the
homepage, from `/request`, or through their agent with `request_repo`. A request lists nothing. The
crawler reads requested repos after the admins' seeds. Its find goes through the hourly approval
[#191](https://github.com/meanwhileso/goodfirsttoken/pull/191) added for every find: a repo with more
than 100 stars whose docs welcome AI help, and whose reading has none of that approval's reasons to wait,
is listed without waiting for an admin. Under the [held items spec](docs/specs/held-items.md), a find
or a policy change that fails a check is held out of the admin queue, and the crawler checks it again
each month.

| Issue | Item | Blocked by | Done in |
|---|---|---|---|
| [#152](https://github.com/meanwhileso/goodfirsttoken/issues/152) | Come back to the page after signing in | Nothing | [#218](https://github.com/meanwhileso/goodfirsttoken/pull/218) |
| [#153](https://github.com/meanwhileso/goodfirsttoken/issues/153) | Record repo requests, and add request_repo | Nothing | [#192](https://github.com/meanwhileso/goodfirsttoken/pull/192) |
| [#154](https://github.com/meanwhileso/goodfirsttoken/issues/154) | Read requested repos in the crawler | #153 | [#193](https://github.com/meanwhileso/goodfirsttoken/pull/193) |
| [#155](https://github.com/meanwhileso/goodfirsttoken/issues/155) | Show requesters to admins, and the count to maintainers | #153, #159 | [#262](https://github.com/meanwhileso/goodfirsttoken/pull/262) |
| [#156](https://github.com/meanwhileso/goodfirsttoken/issues/156) | Request a repo from the homepage and /request | #152, #153 | [#223](https://github.com/meanwhileso/goodfirsttoken/pull/223) |
| [#157](https://github.com/meanwhileso/goodfirsttoken/issues/157) | Show a person's requests on /me | #153 | [#222](https://github.com/meanwhileso/goodfirsttoken/pull/222) |
| [#158](https://github.com/meanwhileso/goodfirsttoken/issues/158) | Offer to request a repo in the give skill | #153 | [#202](https://github.com/meanwhileso/goodfirsttoken/pull/202) |
| [#159](https://github.com/meanwhileso/goodfirsttoken/issues/159) | Register a repo from /maintainers | #152 | [#258](https://github.com/meanwhileso/goodfirsttoken/pull/258) |
| [#160](https://github.com/meanwhileso/goodfirsttoken/issues/160) | Show a person's projects on /me | Nothing | [#234](https://github.com/meanwhileso/goodfirsttoken/pull/234) |
| [#162](https://github.com/meanwhileso/goodfirsttoken/issues/162) | Change a project's settings on the site | #152, #159 | [#261](https://github.com/meanwhileso/goodfirsttoken/pull/261) |
| [#163](https://github.com/meanwhileso/goodfirsttoken/issues/163) | Pause, resume, and read tagged issues now on the site | #162 | [#265](https://github.com/meanwhileso/goodfirsttoken/pull/265) |
| [#164](https://github.com/meanwhileso/goodfirsttoken/issues/164) | Ask to be removed on the site | #162 | |
| [#165](https://github.com/meanwhileso/goodfirsttoken/issues/165) | List a requested repo with 100 stars without waiting for an admin | #154, #176 | [#194](https://github.com/meanwhileso/goodfirsttoken/pull/194) |

## M11 Model policy reader

M10 is the proposed add-a-repo spec, in [#151](https://github.com/meanwhileso/goodfirsttoken/pull/151).

The approved [model policy reader spec](docs/specs/model-policy-reader.md) has Claude Opus 5.5 read a
repo's AI policy and its labels, with the file and lines behind every claim. The Worker checks each
claim against the files. An admin still lists every project, apart from requested repos under the
add-a-repo spec. The crawler stops searching, and new repos come from maintainers, admins, and donors'
requests. #171, #172, and #173 can run at the same time.

| Issue | Item | Blocked by | Done in |
|---|---|---|---|
| [#171](https://github.com/meanwhileso/goodfirsttoken/issues/171) | Stop the crawler's searches, and read seeds monthly | Nothing | [#180](https://github.com/meanwhileso/goodfirsttoken/pull/180) |
| [#172](https://github.com/meanwhileso/goodfirsttoken/issues/172) | Move the policy corpus into shared cases, and build the reader's core and the eval | Nothing | [#182](https://github.com/meanwhileso/goodfirsttoken/pull/182) |
| [#173](https://github.com/meanwhileso/goodfirsttoken/issues/173) | Add the optional Anthropic key, the reader's variables, and the Anthropic API fake | Nothing | [#181](https://github.com/meanwhileso/goodfirsttoken/pull/181) |
| [#174](https://github.com/meanwhileso/goodfirsttoken/issues/174) | Read docs with the model in shadow, through the Message Batches API | #172, #173 | [#183](https://github.com/meanwhileso/goodfirsttoken/pull/183) |
| [#175](https://github.com/meanwhileso/goodfirsttoken/issues/175) | Check labels with the model, in shadow | #174 | [#184](https://github.com/meanwhileso/goodfirsttoken/pull/184) |
| [#176](https://github.com/meanwhileso/goodfirsttoken/issues/176) | Let the model decide finds, weekly reads, pauses, and proposed tags | #175, and an eval run that meets the pass bar | [#186](https://github.com/meanwhileso/goodfirsttoken/pull/186) |
| [#177](https://github.com/meanwhileso/goodfirsttoken/issues/177) | Remove the rules' classification code | #176, right after it | [#187](https://github.com/meanwhileso/goodfirsttoken/pull/187) |

## Dependency graph

An arrow points from an item to the items it unblocks. Colors mark milestones: M1 Foundation, M2 Sign-in, M3 Projects, M4 Claims and live feeds, M5 Skills and harnesses, M6 Public site, M7 Policy crawler, M8 Launch readiness, M9 Agent-side submits, M10 Adding repos, M11 Model policy reader. Arrows that another path already implies are left out, so the tables above are the full list of blockers. Done items have a heavy border.

```mermaid
flowchart TD
  classDef m1 fill:#F2F1FB,stroke:#57606A,color:#0E1116
  classDef m2 fill:#E6F4EA,stroke:#57606A,color:#0E1116
  classDef m3 fill:#FFF1E5,stroke:#57606A,color:#0E1116
  classDef m4 fill:#DDF4FF,stroke:#57606A,color:#0E1116
  classDef m5 fill:#FBEFFF,stroke:#57606A,color:#0E1116
  classDef m6 fill:#FFF8C5,stroke:#57606A,color:#0E1116
  classDef m7 fill:#FFEBE9,stroke:#57606A,color:#0E1116
  classDef m8 fill:#EEF1F4,stroke:#57606A,color:#0E1116
  classDef m9 fill:#E7F5F2,stroke:#57606A,color:#0E1116
  classDef m10 fill:#F6F8FA,stroke:#57606A,color:#0E1116
  classDef m11 fill:#FCEFF6,stroke:#57606A,color:#0E1116
  classDef done stroke:#1A7F37,stroke-width:3px
  n3["#3 Workspace, app, and CI"]:::m1
  n4["#4 Core schemas"]:::m1
  n5["#5 D1 schema"]:::m1
  n6["#6 GitHub fake"]:::m1
  n7["#7 Design system"]:::m1
  n39["#39 Security scans"]:::m1
  n8["#8 Web sign-in"]:::m2
  n9["#9 MCP server and OAuth"]:::m2
  n10["#10 Maintainer tools"]:::m3
  n11["#11 Admin queue"]:::m3
  n12["#12 Issue and PR sync"]:::m3
  n13["#13 Issue room"]:::m4
  n14["#14 Feeds and streams"]:::m4
  n15["#15 Donor tools"]:::m4
  n16["#16 Submit work"]:::m4
  n17["#17 Follow PRs"]:::m4
  n87["#87 Conversation follow-ups"]:::m4
  n88["#88 Settle a follow-up"]:::m4
  n18["#18 Skill build"]:::m5
  n19["#19 Donor skills"]:::m5
  n20["#20 Maintainer and admin skills"]:::m5
  n21["#21 start.md and token hook"]:::m5
  n22["#22 MCP Apps views"]:::m5
  n70["#70 Removal requests"]:::m5
  n80["#80 Delisted in project_status"]:::m5
  n86["#86 Follow-ups in the view"]:::m5
  n23["#23 Homepage"]:::m6
  n24["#24 Project pages"]:::m6
  n25["#25 Issue page"]:::m6
  n26["#26 People and leaderboard"]:::m6
  n27["#27 /me and /maintainers"]:::m6
  n28["#28 Markdown and JSON"]:::m6
  n29["#29 Share cards"]:::m6
  n65["#65 Delist paused private repos"]:::m6
  n94["#94 /me refusal words"]:::m6
  n95["#95 Follow-ups and claims on /me"]:::m6
  n30["#30 Policy crawler"]:::m7
  n31["#31 Re-crawls"]:::m7
  n98["#98 Pauses on /admin"]:::m7
  n32["#32 Deploy workflow"]:::m8
  n33["#33 Static host"]:::m8
  n34["#34 Security review"]:::m8
  n35["#35 Launch video"]:::m8
  n89["#89 Push access on GitHub"]:::m8
  n91["#91 Fold titles, fast update fold"]:::m8
  n92["#92 Repo IDs"]:::m8
  n93["#93 Cap admin queue reads"]:::m8
  n124["#124 Pushed branches"]:::m9
  n125["#125 Clearance and record_pr"]:::m9
  n126["#126 Find unrecorded PRs"]:::m9
  n127["#127 Compare page links"]:::m9
  n128["#128 Skills push and open"]:::m9
  n129["#129 Remove server writes"]:::m9
  n152["#152 Sign-in return path"]:::m10
  n153["#153 Repo requests"]:::m10
  n154["#154 Crawl requested repos"]:::m10
  n155["#155 Request counts"]:::m10
  n156["#156 Request from the homepage"]:::m10
  n157["#157 Requests on /me"]:::m10
  n158["#158 Requests in the give skill"]:::m10
  n159["#159 Register from /maintainers"]:::m10
  n160["#160 Projects on /me"]:::m10
  n162["#162 Settings on the site"]:::m10
  n163["#163 Pause and refresh on the site"]:::m10
  n164["#164 Removal on the site"]:::m10
  n165["#165 List requested repos"]:::m10
  n171["#171 Stop searches"]:::m11
  n172["#172 Corpus, core, and eval"]:::m11
  n173["#173 Key and fake"]:::m11
  n174["#174 Shadow reads"]:::m11
  n175["#175 Label check"]:::m11
  n176["#176 Model decides"]:::m11
  n177["#177 Remove the rules"]:::m11
  n3 --> n4
  n3 --> n6
  n3 --> n7
  n3 --> n18
  n3 --> n32
  n3 --> n39
  n4 --> n5
  n5 --> n8
  n5 --> n13
  n6 --> n8
  n7 --> n22
  n7 --> n23
  n7 --> n24
  n7 --> n25
  n7 --> n26
  n7 --> n27
  n7 --> n33
  n8 --> n9
  n9 --> n10
  n10 --> n11
  n10 --> n12
  n11 --> n20
  n11 --> n30
  n12 --> n15
  n12 --> n24
  n13 --> n14
  n13 --> n15
  n14 --> n22
  n14 --> n23
  n14 --> n24
  n14 --> n25
  n14 --> n26
  n15 --> n16
  n16 --> n17
  n16 --> n22
  n16 --> n27
  n17 --> n19
  n17 --> n26
  n17 --> n86
  n17 --> n87
  n17 --> n88
  n17 --> n89
  n18 --> n19
  n18 --> n20
  n19 --> n21
  n20 --> n70
  n70 --> n80
  n21 --> n34
  n23 --> n28
  n23 --> n35
  n24 --> n28
  n24 --> n65
  n25 --> n28
  n25 --> n35
  n26 --> n28
  n26 --> n29
  n27 --> n28
  n27 --> n94
  n27 --> n95
  n28 --> n34
  n30 --> n31
  n31 --> n34
  n31 --> n98
  n32 --> n33
  n124 --> n125
  n125 --> n126
  n125 --> n127
  n126 --> n128
  n127 --> n128
  n128 --> n129
  n172 --> n174
  n173 --> n174
  n174 --> n175
  n175 --> n176
  n176 --> n177
  n33 --> n34
  n152 --> n156
  n152 --> n159
  n153 --> n154
  n153 --> n155
  n153 --> n156
  n153 --> n157
  n153 --> n158
  n159 --> n155
  n152 --> n162
  n159 --> n162
  n162 --> n163
  n162 --> n164
  n154 --> n165
  n176 --> n165
  class n3,n4,n18,n32,n39,n6,n7,n5,n8,n13,n33,n14,n9,n23,n25,n10,n35,n12,n11,n24,n15,n20,n65,n16,n30,n70,n31,n17,n80,n22,n27,n19,n91,n92,n93,n26,n21,n29,n28,n34,n171,n172,n173,n174,n175,n176,n177,n153,n154,n165 done
```

## Maintainer steps

These need access to accounts, so they are done by maintainers and have no issues.
[docs/self-hosting.md](docs/self-hosting.md) has the details for each deploy step.

To start staging deploys, once #32 merges:

- Create the staging and production GitHub OAuth apps, each with the callback URLs
  `https://<domain>/auth/callback/github` and `https://<domain>/auth/callback/mcp`.
  Keep wildcard matching off. GitHub has no API for creating the apps.
- Create the Cloudflare API token or the credential broker, and add each domain's zone to the
  Cloudflare account. The deploy creates D1, the queues, and KV, and attaches the primary and redirect
  domains itself.
- Create the `staging` and `production` GitHub environments, limit each to `main`, and fill them with
  their settings as secrets.
- Sign-in (#8), the MCP server (#9), and the sync (#12) add settings each environment needs before its
  first deploy: `SIGN_IN_LIMITER_NAMESPACE_ID`, `MCP_LIMITER_NAMESPACE_ID`, `TOKEN_LIMITER_NAMESPACE_ID`,
  `STREAM_LIMITER_NAMESPACE_ID`,
  `OAUTH_CLIENT_ID`, `ADMIN_GITHUB_IDS`, and the secrets `OAUTH_CLIENT_SECRET`, `AUTH_SECRET`, and
  `GH_SERVICE_TOKEN`.
  [docs/self-hosting.md](docs/self-hosting.md) says what each one is.
- Set the repository variable `DEPLOY_STAGING` to `true`.

Once #39 merges:

- Keep CodeQL default setup off, and turn on private vulnerability reporting and Dependabot alerts.
- Run "Security on main" by hand twice, and check that the second run files no new code scanning alerts.
- Open one pull request from a fork, and check that every check runs and passes on it.
- Then add the security jobs as required checks, and the code scanning ruleset, in the order
  [docs/architecture.md](docs/architecture.md) gives.

Once #33 merges, for staging and then production:

- Set up the static host as [docs/self-hosting.md](docs/self-hosting.md#the-static-host) says: the
  `<WORKER_NAME>-static` bucket, its custom domain, and the `Access-Control-Allow-Origin` header rule.
- Keep Cloudflare's cookies off the static host. Bot Fight Mode and challenges can set cookies for the
  whole zone, so either keep them off for all of `goodfirsttoken.org`, or put the static host on a domain
  in a zone of its own. The guide says why.
- Give the deploy credential Workers R2 Storage Edit, set `STATIC_ORIGIN`, and deploy. Then check a
  byte range on the video with the `curl` command there.

Before launch, once #34 merges:

- Open the three seed issues the launch video shows, set their numbers, and their titles if they differ,
  in `DEMO` in `video/index.html`, and run `pnpm video:render`.
- Register `meanwhileso/goodfirsttoken` as project number one and tag its seed issues.
- Run the real harnesses against staging. These runs spend real tokens, so they are never automatic.
- Set the repository variable `DEPLOY_PRODUCTION` to `true`. The first production deploy is the launch.

## After v1

Follow-ups become issues tagged `goodfirsttoken` at launch, so the first work people do through Good First
Token is on Good First Token itself: sharing vouch lists between projects, a GitHub App for instant
sync, and installers for more harnesses. The [open questions](docs/specs/v1.md#open-questions) in the
spec get answered along the way, each in the issue that runs into it.
