# RazaaiRelay · 2 minutes 45 seconds

Keep the final export under three minutes including titles. Use a visible **FICTIONAL DEMO · simulated handoff** caption. Film only consenting teammates. Hide credentials, account identifiers, personal details and private locations. Use the revision path in [the operator checklist](DEMO_RUNBOOK.md). Record each write once, then edit the footage.

| Time | Picture | Suggested narration |
|---|---|---|
| 0:00–0:13 | At the pickup point, show the six-blanket prop and its printed M6F label. Cut to Mumbai Sites. | “On a cold night, a headcount can change after volunteers have been dispatched. Which blankets can a coordinator safely move?” |
| 0:13–0:32 | Show Worli requesting nine, six allocated to one approved mission and three uncovered. Scan the bag and show Worli. No claim yet. | “This bag is assigned to Worli. Its QR identifies the physical package. Its current assignment comes from the signed-in workspace.” |
| 0:32–0:51 | Volunteer reports three at Worli. Coordinator refreshes, checks the fictional count and verifies the report. | “A new field count says three still need blankets. The report needs review. Saving it alone leaves the approved plan intact.” |
| 0:51–1:16 | Zoom on the protected and eligible groups. Show the single eligible mission, approve the revision, then show the released bag. | “Claimed or collected bags lock their entire mission. This mission is still unclaimed. Approval changes demand from nine to three and releases the whole six-blanket mission in one DynamoDB transaction.” |
| 1:16–1:39 | If available show M3D covering Worli. Separately create and approve M6F for the new site. Rescan the original QR. Show the current destination in mission details. | “The replacement is a separate reservation and approval. The same QR now resolves a new destination. The previous assignment is obsolete.” |
| 1:39–1:58 | Two signed-in volunteers start on the same available card. Carrier claims first. Show the second claim conflict. Briefly show the actual DynamoDB bag state CLAIMED. | “Cognito identifies the volunteer. API Gateway checks the token. Lambda uses a conditional DynamoDB write so only one volunteer gets this bag.” |
| 1:58–2:23 | Scan the bag in the app and confirm collection. Walk to the second landmark. Show the phone proximity result or clearly label a manual arrival. Hand the prop to a teammate and confirm handoff. | “Collection moves the blankets into volunteer custody. Arrival keeps them there. After this simulated transfer the volunteer reports the handoff. It is not independent proof of receipt.” |
| 2:23–2:45 | Show AWS DynamoDB projected fields for M6F and the destination request. Cut to refreshed Activity and Supplies. End on the product name. | “Lambda records the handoff and moves six from active coverage to delivered in the same transaction. The coordinator can see what changed and the physical stock is counted once.” |

**Backup cuts**

- No second volunteer? Replace 1:39–1:58 with the real first claim plus a labelled local competing-claim test from `npm.cmd test`. Explain that the race was tested locally.
- No authorised revision? Use clearly labelled local Delhi rehearsal footage for the revision segment and explain the change of dataset. Never imply that two distinct bags are one continuous live journey.
- Keep actual AWS evidence in frame. A diagram alone does not demonstrate service use. Do not film raw tokens, owner IDs or sign-in entry. If the final delivery did not occur, show the last confirmed state.

**Submission** — The [official rules](https://www.wemakedevs.org/aws/winter/rules) require a public repository, a short writeup and a public or unlisted YouTube video under three minutes demonstrating AWS use. Name the AI tools in the writeup. Check repository and video links signed out, confirm the deadline on the [event page](https://www.wemakedevs.org/aws/winter) and submit once per team.
