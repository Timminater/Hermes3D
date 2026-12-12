# Stand-up handoff to Hermes Kanban

After a gateway-linked stand-up completes, open the stand-up board or **HQ → Playbooks**. Under **Kanban follow-up**, select a participant’s current work or recorded blocker, enter an actionable title, and select **Create Kanban task**. The panel shows the actual Hermes profile ID and the selected native board. The task enters that board’s inbox for triage and carries the original meeting ID, profile, and evidence in its description.

Each source accepts one explicitly entered action. Closing or reopening the view, restarting Studio, or finishing the next meeting never submits an action. After an interrupted transfer, reopen the same completed meeting and select **Retry Kanban transfer**. The original board, backend, title, profile and operation key are saved before submission. A retry reuses that key. Before recording the result, Studio checks the task ID, operation key and assignment against the original board, including archived tasks. The panel then shows the verified task ID and repeat requests return the saved result.

Handoff requires the native Hermes Kanban connection with task listing, task creation and an available profile roster. The source profile must still exist by its exact ID. Snapshots created before gateway binding and snapshots from a different gateway cannot be handed off. If the board or backend changes after a transfer began, return to the original connection and board before retrying. The view handles the current completed stand-up and does not provide a meeting archive.

The explicit retry design draws on the replay control in [EuphoriaLux/Hermes3D](https://github.com/EuphoriaLux/Hermes3D/commit/0859570331629db1b9eeaa19634635a2bd62c8ca).
