# HR manager for the standalone adapter

HR answers a practical question for a task. Is a suitable specialist available, or should the office recruit one? The HR manager has a chat profile and a workspace in **HQ**. The standalone adapter owns the staff records and runs the assignments. Studio owns the organization chart and desk layout. This feature does not manage native Hermes Agent profiles, demo rosters or custom HTTP providers.

## Connect a test office

Use Node 22.22.1 and install the locked dependencies with `npm ci --ignore-scripts`. Start in a private environment. Use a fresh state directory for a trial. Existing standalone installations should back up their adapter state while stopped before switching versions. Only run one adapter against each directory.

1. Configure `HERMES_API_URL`, `HERMES_API_KEY` if needed and `HERMES_MODEL` for an OpenAI-compatible provider. Use a provider with function calling for staffing requests in chat. The HQ form does not depend on a model choosing a tool.
2. Generate a private adapter token, for example with `openssl rand -hex 32`. Put the settings below in a private `.env.local` at the project root. Replace the placeholder twice with the same secret. Keep this file out of Git.
3. Start `npm run hermes-adapter` and `npm run dev` in separate terminals. Open [the office](http://127.0.0.1:3000/office). Restart both processes after changing the environment.

```dotenv
HERMES_ADAPTER_HR=1
HERMES_ADAPTER_TOKEN=replace-with-private-token
HERMES_ADAPTER_HOST=127.0.0.1
HERMES_ADAPTER_PORT=18789
HERMES3D_GATEWAY_URL=ws://127.0.0.1:18789
HERMES3D_GATEWAY_ADAPTER_TYPE=hermes
HERMES3D_GATEWAY_TOKEN=replace-with-private-token
```

The adapter defaults to HR off. `HERMES_ADAPTER_HR_MODELS` optionally lists additional provider model IDs separated by commas. Use only models supported by the configured endpoint. Keep provider credentials on the server. Studio users share the configured adapter's operator authority. Only give trusted operators access to Studio and the gateway. Configure `STUDIO_ACCESS_TOKEN` and secure the connection before allowing remote access.

**Provider charges.** Assignments and training call the configured provider. Staffing credits express your staffing plan. They do not measure usage, limit token consumption or enforce a provider invoice cap. Set a separate spending limit at your provider.

Use an endpoint that honors `tool_choice: "none"` and isolates its own execution environment. HR offers no adapter tools for specialist assignments or coaching evaluations. The adapter cannot enforce how a remote service handles its own tools. Staffing does not grant system access, install packages or change the endpoint's permissions.

## Request staff for a task

1. Open **HQ → HR Office → Policy**. Add the **Editorial** department with two staff positions and four credits. Add the **Handbook** project with four credits. Save the policy. Keep automatic hiring and automatic coaching off for a first trial.
2. In **Staffing**, enter **Proofreader**, **Editorial**, **Handbook**, one credit, the **quality-check** skill and a concrete task such as “Proofread this sentence and return the corrected text. The team are ready.” Select **Temporary hire** for a time-limited position. Review and confirm the request.
3. HR first looks for an idle, active and unprotected employee with the matching role and all required skills. Existing department and project assignments must be compatible. Temporary staff must cover the requested date and are eligible only for temporary work. An eligible employee can start immediately. Otherwise the request waits for approval under the default policy.
4. Review the vacancy and approve or reject it. A hire consumes one position and the requested credits in **both** budgets. Both limits must exist even for manual hiring. An approval rechecks availability and capacity. A failed capacity check leaves the request open. Reusing an employee adds no staffing credits.
5. Check the result under **Staffing**. The card retains up to 4,000 characters of the response. Submit a second task with the same requirements and verify the same employee ID handles it. **Employees** shows the profile, model, activity and review.

**Chat with HR Manager** accepts natural language when the provider supports tool calling. For example, “Request a temporary Proofreader for Editorial on project Handbook. Use one staffing credit and the quality-check skill. Correct this sentence and return the edit …”. Both the primary agent and HR Manager can request staffing. The manager can also inspect the staffing summary. Neither can approve a vacancy, change limits or dismiss an employee through a chat tool. Verify the request in HQ before relying on a chat reply.

**Policy** can allow automatic temporary hires within both budgets. Permanent hires always need an operator. Once approved, the adapter creates a persistent agent with a role, task boundaries, skills and a model. It uses task length, complexity signals and staffing credits to choose among allowed model IDs. The heuristic recognizes names such as mini or reasoning and falls back to the configured default. It does not retrieve provider prices.

**Future due date** schedules a review. HR can identify an existing candidate at submission, without hiring or running the task. Startup and hourly checks move due requests to the approval queue. An operator must confirm dispatch, even with automatic hiring enabled. You can reject future requests or hand assigned work to another qualified employee. A changed assignment is checked again on approval.

### Request through a department lead

1. In **HQ → HR Office → Policy**, set the department and project limits. Under the department's limit, choose an **Authorized staffing lead** and save the policy. Choose an active profile already assigned to the department in HR, or choose an active unassigned profile and designate its staffing department here. Each profile can be authorized for one department. Set visual leads and reporting lines separately in Studio's organization chart.
2. In **Staffing → Request through a department lead**, open the lead's chat. With a provider that supports function calling, specify the specialist role, task, existing project with a staffing budget, estimated staffing credits, and whether the appointment is temporary or permanent. Mention any skills from the [approved list](../../server/hr/development.js) and put other requirements in the task. Include a review date for future work. The adapter supplies the department from the profile's authorization at the start of the chat turn.
3. Check **Vacancies and assignments** for the entry and its requesting department lead. Approve or decline it as an operator. Lead requests wait for approval before any assignment, hire, or model call for the task, including when automatic temporary hiring is enabled. Approval uses the existing specialist matching, department headcount, and department and project budgets.

To revoke access, choose **No staffing lead** and save the policy. Moving a profile to a different HR department or making it unavailable also revokes the grant. Existing requests stay available for operator review. Only direct chat makes the staffing tool available to the authorized profile.

Use **Department onboarding guidance** in the department limit to give newly hired specialists instructions about the team's working practices. HR includes that guidance in their generated prompt and updates the generated onboarding section when reassigning a managed specialist. Keep sensitive data out of prompts sent to the configured model provider.

## Organization and availability

The protected HR Manager leads Human Resources when the role is open. HR and the primary Hermes profile have permanent protection. **Policy** can protect additional active employees. While HR is enabled, create and remove staff through HR. The old creation and dismissal controls are disabled. The HR manager has a chat profile and a dedicated HQ panel in the existing office.

Studio synchronizes departments, roles and available reporting lines while connected. Resolve conflicting saved assignments under **View organization and desks**. Saved desk placements use the Standard layout. A missing seat does not prevent an agent from working. Standby and archived profiles keep their reserved desks. Dismissal releases their assignments.

New employees have a 14-day probation review. A temporary appointment runs for 30 days. At expiration HR moves the employee to standby once the employee is unprotected, idle and free of assigned work and enabled scheduled jobs. Explicitly restoring an expired appointment renews it for another 30 days.

## Review and coach an employee

Open **Employees** and choose a specialist. Run counts describe what the adapter observed. A completed HTTP turn is not proof of good work. Use a representative test to check quality. HR records repeated failure categories, workload, credits per completed run, overlap with other roles, gaps in coverage and possible promotion or reassignment.

1. Select coaching instructions, a permitted model or a trusted skill. The built-in skills cover handoffs, quality checks, source review, structured reporting and task planning. Each adds guidance to the agent prompt. They confer no system permissions and do not install third-party code.
2. Enter one evaluation task and a phrase that only a satisfactory result should contain. For instance, ask for a release recommendation with a decision line and require a specific decision label. Avoid sensitive data. Two provider calls will see the relevant profile prompt and test task. Neither call can use the adapter's agent tools. The comparison omits live chat history and does not change run statistics.
3. Choose **Review A/B test** and confirm the evaluation. The original must miss the phrase and the proposed version must contain it. Matching ignores case, normalizes whitespace and respects word boundaries. Inspect both excerpts. This is a narrow acceptance test. It cannot judge general accuracy.
4. Choose **Apply tested changes** to activate a passing candidate. Optional automatic coaching applies a passing change after an operator initiates the evaluation. A change to the live prompt or model invalidates the comparison. The adapter stores a checkpoint when it applies a change, so another comparison can build on the current skills. **Roll back** restores the previous configuration.

HR checks the first 12 comparable production outcomes after activation. It rolls back the change after at least three relevant failures if the failure rate exceeds the baseline by at least 25 percentage points. The baseline uses recent relevant runs on the previous model, defaulting to zero with fewer than four samples. Provider authentication, network, rate-limit, timeout and cancellation errors are excluded from this decision.

## Staffing review

The weekly report summarizes the current staff, committed credits, completed and failed runs across the last seven UTC dates, upcoming work and recommended actions. HR retains the latest 12 reports. Individual dossiers provide more detail.

| Default days without a recorded run | What HR considers |
| --- | --- |
| 7 | Review why the specialist has been idle and check future work. |
| 14 | Consider a new assignment. |
| 30 | Consider standby. |
| 60 | Consider archiving after a handover. |
| 90 | Consider permanent dismissal after a handover and approval. |

The five thresholds are configurable. HR checks planned requests, available backups and unique skills before recommending a reduction. Inactivity alone never deletes a profile.

## Reassign, pause or retire

- **Reassign** changes the role and department. This also updates the generated instructions for a specialist hired through HR. A move must fit the receiving department. Review manually written instructions separately.
- **Hand over** moves ownership of pending and planned HR tasks and appends the employee's saved memory, task references and your notes to the recipient's memory. Choose an active, unprotected and idle successor with the right role, skills, project and contract length. Summarize decisions from chats yourself. Full transcripts stay with the original profile. Verify the destination before confirming the transfer. Redaction of known secrets cannot remove every sensitive detail. Enabled scheduled jobs require separate resolution.
- **Standby** pauses work while reserving headcount and credits. **Archive** also releases capacity. Both keep the profile for restoration. Finish running work and hand over open assignments first. Restoring checks the current limits.
- **Permanent dismissal** requires an archived employee, a separate confirmation and the exact profile ID. If there is memory or chat history, HR checks that a current handover is intact, including a note when there are chats. It removes the registry profile, stored files, sessions, conversation history and remaining disabled jobs. HR requests, audit entries, reports, run receipts, prior transfers and backups can retain references or content. Use a separate retention process for data erasure.

## Operations and recovery

**Activity** contains the latest reports and the chronological record of staffing decisions. Use **Run review** at any time. The adapter checks deadlines at startup and once per hour. Scheduled reviews do not initiate model calls. Operator actions carry a connection scope, snapshot revision and unique submission key. On a connection failure, check the same office and retry the original operation if Studio offers that option. A repeated key with different contents is rejected. After an adapter restart, check the staffing history before submitting new work.

The adapter stores HR in its normal single-writer state file (`hermes3d-adapter-state.json` in `HERMES_ADAPTER_STATE_DIR`, defaulting to `$HOME/.hermes`). Protect the directory and backups as sensitive material. Chat outcomes, personnel statistics and run receipts are committed together before the final chat event. After a crash the adapter reconciles interrupted assignments against stored outcomes and never automatically repeats an interrupted model call. Reports are capped at 12. Requests, decision records and submission receipts grow with usage. Monitor disk space.

To disable HR, set `HERMES_ADAPTER_HR=0` and restart the adapter. The manager and HR controls disappear, stored personnel data remains, and standby and archived employees stay unavailable. Active specialists remain usable. Re-enable HR to resume reviews and lifecycle management. Before downgrading, restore a matched application and state backup with the adapter stopped.

## Implementation and verification

This extension was developed for the Hermes3D standalone adapter. It builds on the [organization](organization.md) and [team](teams.md) integrations. The identifiers below describe this extension separately from the original 32-source register.

| Features | Where to review |
| --- | --- |
| R99 manager and dashboard, R100 skill gaps, R101 workload | [HR Office](../../src/features/office/hr/HrOffice.tsx), [overview](../../src/features/office/hr/HrPanel.tsx), [gateway](../../server/hermes-gateway-adapter.js) |
| R102 hiring, R103 profile and instructions, R104 model selection, R105 department, lead and desk, R106 temporary appointments | [Staffing](../../server/hr/personnel-staffing.js), [organization](../../src/features/office/hr/hrOrganization.ts) |
| R107 probation, R108 dossiers, R109 reviews, R110 recurring failures | [Personnel state](../../server/hr/personnel-state.js), [reviews](../../server/hr/development-review.js) |
| R111 coaching, R112 skills, R113 model advice, R114 comparison, R115 rollback | [Development](../../server/hr/development.js), [employee panel](../../src/features/office/hr/HrEmployees.tsx) |
| R116 promotion, R117 inactivity, R118 duplicate roles, R119 transfer between departments, R120 standby | [Reviews](../../server/hr/development-review.js), [personnel changes](../../server/hr/personnel-lifecycle.js) |
| R121 handover, R122 archive and restore, R123 dismissal | [Lifecycle](../../server/hr/personnel-lifecycle.js), [handover tests](../../tests/unit/hrTransfers.test.ts) |
| R124 headcount, R125 department and project budgets, R126 cost per completion, R127 protection | [Staffing policy](../../src/features/office/hr/HrPolicyPanel.tsx), [budget checks](../../server/hr/personnel-staffing.js) |
| R128 future requests, R129 weekly report, R130 decision log | [HR service](../../server/hr/index.js), [staffing](../../src/features/office/hr/HrStaffing.tsx), [activity](../../src/features/office/hr/HrPanel.tsx) |

Run these checks with disposable state. The [adapter acceptance tests](../../tests/unit/hrAcceptance.test.ts) start real adapter processes, exercise the WebSocket protocol and use only a scripted loopback completion provider. The [browser tests](../../tests/e2e/hr-office.spec.ts) simulate the gateway to check operator confirmations and capability detection. Install Chromium for Playwright first. See [the full validation procedure](validation.md) for the application-wide suite.

```sh
npm run test -- --run tests/unit/hr*.test.* tests/unit/hermesGatewayAdapterPersistence.test.ts tests/unit/officeOrganization.test.ts tests/unit/organizationPanel.test.tsx tests/unit/teamRunPanelScope.test.tsx
HERMES3D_E2E_GATEWAY=1 npm run e2e -- tests/e2e/hr-office.spec.ts --workers=1 --timeout=80000
```

Local integration checks on Linux with Node 24.22.3 passed all 72 tests in the first command. A repeated immediate restart after a coached reply exposed a gap between the terminal event and the personnel update. Commit `b21c93b` stores both outcomes together. The lifecycle suite tests a successful commit and an aborted write. Five consecutive runs of the four adapter acceptance tests passed after the fix. The delivered PR records the full CI, browser and container results. No paid provider or production office is required for these checks.
