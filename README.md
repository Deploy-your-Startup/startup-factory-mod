# startup-factory-mod

A Claude Code mod that turns a factory workspace into a live dashboard: one pane with every startup and tooling repo from `projects.yaml`.

- **Live orders**: while an order of your local Factory Hub is under way, or when you
  choose one, it is drawn in the isometric factory hall of
  [the AI factory page](https://deploy-your-startup.com/ai-factory/). The working
  station is lit, one that waits for you glows sand, a stopped one is red. The rocket is
  a dashed plan until the order is built, checked and reviewed; it takes off only for a
  finished result. Without an order there is no hall.
- **Stations**: press one to read what went in, what happened and what came out, round
  by round
- **Waiting for you**: an order that needs your approval or an answer shows above the
  prompt, with a link into the Hub. **Hide** puts that one request aside.
- **One small works per startup**, problems first. The lamp is its health (green live,
  yellow to check, red down); lit windows and smoke mean it is deployed and not down. Beside it: website
  status and response time (`url:`), ready pods from `kubectl --context
  <kubectl_context>`, git branch, last commit, changed files, ahead and behind
- **Tooling** repositories stay folded behind a button that says how many need a look
- **Status line**: `Factory 5/10 live · 1 waiting for you · 2 dirty · 1 down`
- Git is re-read every 2 minutes and after each Claude turn; website and cluster
  checks run on open and with the **Run checks** button
- **Widget**: minimized in the desktop app, the pane shrinks to the numbers alone
- **Factory look**: in the desktop and mobile apps a factory workspace is painted in
  matte anthracite and warm yellow (warm grey in light mode), over a large, faint and
  still factory hall (`hooks/scene.ts`), with tool calls in a monospaced face. Turn it
  off with the mod's `theme` option. The terminal and editors keep their own look.

The terminal draws no pictures: there an order's line is one row of station names and
each startup has a colored dot.

The pane opens by itself in a session started in a factory workspace: a folder with a
`projects.yaml`, or a repository up to four levels beneath one, such as
`projects/tooling/<name>` (in a terminal from 144 columns). `/factory` opens it anywhere.

## Install

Workspaces created from
[startup-factory-template](https://github.com/Deploy-your-Startup/startup-factory-template)
enable the mod in their `.claude/settings.json`; Claude Code offers to install it when
you trust the folder. Anywhere else, at a Claude Code prompt:

```
/plugin marketplace add Deploy-your-Startup/startup-factory-mod
/plugin install startup-factory@startup-factory-mod
```

Enabling the mod in a workspace's settings does not install it. If the dashboard never
appears, check `claude plugin list`; when the mod is missing, install it as above. In
the desktop app: **+** next to the prompt box, **Plugins**, **Add marketplace** with
`Deploy-your-Startup/startup-factory-mod`, then **Add plugin**.

## Where orders come from

The mod runs `startup factory runs list` and `runs show` (a `startup` CLI that has the
`runs` command; run the CLI installer again to update). Both only read. Orders are
started, answered and approved in Factory Hub, never here. An order under way is read
every 10 seconds, the overview every 30 seconds, every 2 minutes when nothing is under
way, and every 5 minutes when no Hub answers. If the Hub stops answering, the last
picture stands still and the pane says when it was read.

## Registry fields it reads

```yaml
projects:
  - name: example-app
    repo: https://github.com/example-owner/example-app.git
    deployed: true                         # card in the "Live" section
    kubectl_context: example-app-production # pod check in this context’s namespace
    url: app.example.com                      # website check + link
```

Pod checks use the namespace configured in each Kubernetes context (or `default`
when none is configured). Startups sharing a cluster need separate contexts with
their own namespaces. Only Ready pods and completed jobs count as healthy; an
empty namespace is shown as needing attention.

## Develop

```bash
claude plugin validate .
claude plugin test .
```

`tsc -p .` type-checks once Claude Code has loaded the mod (it writes
`.claude-plugin/types/`).

`hooks/hall.ts` draws the same hall as Factory Hub's `static/vendor/dys/hall.mjs`. When
the hall changes there, carry the change over.

The look needs an engine that has `$.theme` (Claude Code 2.1.325 has it, 2.1.311 does
not). On an older engine the dashboard loads without it, and `claude plugin test .`
cannot run the tests that answer `theme.set`.

`hooks/make-colors.js` and `hooks/make-colors.d.ts` are copied unchanged from Claude
Code's `plugin-authoring` skill and build the palette from the few colors in
`hooks/register.tsx`. Copy them again when the build updates; do not edit them.
