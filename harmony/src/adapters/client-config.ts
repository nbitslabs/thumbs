export function clientConfig(port: number, host = "127.0.0.1"): string {
  const url = `http://${host.includes(":") ? `[${host}]` : host}:${port}/mcp`;
  const auth = "Bearer ${THUMBS_TOKEN}";
  return `Store the token in THUMBS_TOKEN in your environment. Examples use a placeholder, never the real token.

Claude Code:
claude mcp add --transport http thumbs ${url} --header "Authorization: ${auth}"

Codex (~/.codex/config.toml):
[mcp_servers.thumbs]
url = "${url}"
http_headers = { "Authorization" = "${auth}" }

Generic JSON (Hermes and other MCP clients):
${JSON.stringify({ mcpServers: { thumbs: { type: "http", url, headers: { Authorization: auth } } } }, null, 2)}

Environment placeholder substitution varies by client. Never commit a real token to a config file.`;
}
