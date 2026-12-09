# Export THUMBS_TOKEN privately in this shell before running.
# Replace 127.0.0.1 with your computer's Tailscale IP for remote clients.
claude mcp add --transport http thumbs http://127.0.0.1:8765/mcp \
  --header "Authorization: Bearer ${THUMBS_TOKEN}"
