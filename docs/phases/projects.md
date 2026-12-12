# Active projects and daily briefing

Open **HQ → Projects**, enter a GitHub repository such as `owner/repo`, and select **Set project**. Studio saves the filter for the current gateway URL. **Clear filter** restores the full Studio task view and the default GitHub queue and checkout view. Older Studio cards without a project reappear when the filter is cleared.

The GitHub terminal lists open pull requests and scopes **My Queue** to the active repository. GitHub reads, reviews, and comments use the existing server-side GitHub CLI credentials. The `STUDIO_GITHUB_OWNERS` restriction applies before selecting a disallowed repository or requesting its data. A repository that was renamed or transferred must be selected by its current name. Existing review actions still use GitHub’s permissions.

**New Task** assigns the active project to cards created in Studio’s task store. The filter only changes which Studio cards are visible. Hermes Kanban cards remain scoped to the board selected by Hermes, and task creation still targets the native board when supported. Existing cards and cards recovered from agent activity keep their existing project metadata.

The **Daily briefing** uses explicitly tagged Studio tasks and open pull requests from the active repository. It identifies tasks that need attention and pull requests with requested changes or failing checks. It shows work in progress, next steps based on task and PR status, and tasks marked done with an update on the current local day. Each item opens its task or GitHub pull request. GitHub contributes the up-to-25 open pull requests returned by the repository view. Native board cards and automatically inferred work lack reliable repository associations and are omitted from this briefing. The panel reports unavailable sources and does not send its evidence to a model.

Implementation references

- GitHub project scoping and Studio card ownership [wahyusurya/Hermes3D](https://github.com/wahyusurya/Hermes3D/commit/eabea7ba330e43b546f3c020af2c234b1b336b60)
- Briefing grounded in project state [onursi/Hermes3D](https://github.com/onursi/Hermes3D/commit/fd7aa14deececf29aa5208ef525f20fc092ee0b0)
