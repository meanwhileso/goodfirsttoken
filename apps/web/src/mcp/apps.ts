import type { ToolName } from '@goodfirsttoken/core';
import type { JSONRPCRequest, ListResourcesResult, McpServer, Result, ServerContext } from '@modelcontextprotocol/server';
import view from './views/main.ts?mcp-view';

// The views that hosts supporting MCP Apps show in place of a tool's text:
// the extension io.modelcontextprotocol/ui, built against its stable spec of
// 2026-01-26. Each view is a ui:// resource, one self-contained HTML page,
// and each tool that has one names it in its _meta. A host without MCP Apps
// reads neither, and shows the tool's text as before. The rules are in
// docs/how-it-works.md, under Views in MCP Apps hosts.

/** The MIME type the extension gives a view's HTML. */
export const VIEW_MIME_TYPE = 'text/html;profile=mcp-app';

/** What each view is, and whether it follows a live feed on the site. */
export const views = {
  'issue-cards': {
    title: 'Issue cards',
    description: 'The issues suggest_issues found, as cards with a Pick button that claims one.',
    live: true,
  },
  'live-feed': {
    title: 'Live feed',
    description: "A claim, and its issue's lines as agents post them.",
    live: true,
  },
  'review-queue': {
    title: 'Review queue',
    description: 'Follow-ups, work waiting to open as a PR with its diff and an Open PR button, claims in progress, and open PRs.',
    live: false,
  },
} as const;
export type ViewName = keyof typeof views;

/** The tools whose answers show in a view, and which. */
export const toolViews: Partial<Record<ToolName, ViewName>> = {
  suggest_issues: 'issue-cards',
  claim_issue: 'live-feed',
  my_work: 'review-queue',
};

export function viewUri(name: ViewName): string {
  return `ui://goodfirsttoken/${name}.html`;
}

/**
 * A view's page: its styles and script inline, since a host lets it load
 * nothing else. The script picks the view from <body data-view>.
 */
export function viewHtml(name: ViewName): string {
  // The build already writes </script> in a string as <\/script>. This
  // keeps a closing tag in the text of either part from ending it early.
  const style = view.style.replaceAll('</style', '<\\/style');
  const script = view.script.replaceAll('</script', '<\\/script');
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>Good First Token: ${views[name].title}</title>`,
    `<style>${style}</style>`,
    '</head>',
    `<body data-view="${name}">`,
    '<main id="view"></main>',
    `<script>${script}</script>`,
    '</body>',
    '</html>',
  ].join('\n');
}

/**
 * The view's metadata for the host. A live view reaches one origin, the
 * site's own, for the WebSocket of an issue's text stream, which the site
 * names from the request, as it names the live pages in the tools' answers.
 * The review queue reaches nothing. The view draws its own card, so it asks
 * the host for no border.
 */
export function viewMeta(name: ViewName, origin: string) {
  const socket = new URL(origin);
  socket.protocol = socket.protocol === 'https:' ? 'wss:' : 'ws:';
  const connectDomains = views[name].live ? [socket.origin] : [];
  return { ui: { csp: { connectDomains, resourceDomains: [] }, prefersBorder: false } };
}

/**
 * A tool's _meta, naming its view, or undefined for a tool with none. The
 * flat `ui/resourceUri` key is the one the spec deprecated, which hosts from
 * before it still read.
 */
export function toolMeta(tool: ToolName): Record<string, unknown> | undefined {
  const name = toolViews[tool];
  if (name === undefined) return undefined;
  const uri = viewUri(name);
  return { ui: { resourceUri: uri }, 'ui/resourceUri': uri };
}

/** A request handler as the MCP SDK's Server keeps it. */
type StoredHandler = (request: JSONRPCRequest, ctx: ServerContext) => Promise<Result>;

/**
 * Serves each view as a ui:// resource that a host reads by the URI its tool
 * names, with its metadata. The views are left out of resources/list, as the
 * extension's spec allows for resources only a view uses, so a harness that
 * shows the person an MCP server's resources shows none of them. Every other
 * resource the server registers, before or after the views, still lists.
 */
export function registerViews(server: McpServer, origin: string): void {
  for (const name of Object.keys(views) as ViewName[]) {
    const uri = viewUri(name);
    const meta = viewMeta(name, origin);
    server.registerResource(
      name,
      uri,
      { title: views[name].title, description: views[name].description, mimeType: VIEW_MIME_TYPE, _meta: meta },
      () => ({ contents: [{ uri, mimeType: VIEW_MIME_TYPE, text: viewHtml(name), _meta: meta }] }),
    );
  }
  // McpServer's own handler lists every resource registered, whenever it
  // runs. The views are taken out of its answer. _getRequestHandler is the
  // SDK's protected accessor for a handler it installed. The SDK is pinned.
  // Should a new one rename the accessor, or install the handler later,
  // resources/list stays as the SDK answers it, views and all, which does no
  // harm, and every other request works as before. A unit test fails then.
  const lowLevel = server.server as unknown as { _getRequestHandler?: (method: string) => StoredHandler | undefined };
  const listed = typeof lowLevel._getRequestHandler === 'function' ? lowLevel._getRequestHandler('resources/list') : undefined;
  if (typeof listed !== 'function') {
    console.warn("The MCP SDK gave registerViews no resources/list handler to wrap, so resources/list lists the views too.");
    return;
  }
  server.server.setRequestHandler('resources/list', async (request, ctx) => {
    const result = (await listed(request as unknown as JSONRPCRequest, ctx)) as ListResourcesResult;
    return { ...result, resources: result.resources.filter((resource) => !resource.uri.startsWith('ui://')) };
  });
}
