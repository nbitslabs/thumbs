#!/bin/bash
set -euo pipefail
unset CDPATH

label=com.nbitslabs.thumbs-harmony
plist_dir=${THUMBS_H_PLIST_DIR:-"$HOME/Library/LaunchAgents"}
plist_path=$plist_dir/$label.plist
launchctl_bin=${THUMBS_H_LAUNCHCTL:-launchctl}
target=gui/$UID/$label
log_dir=$HOME/Library/Logs/thumbs-harmony
usage="Usage: bash tools/service.sh install|uninstall|status|restart|plist"

fail() {
  printf '%s\n' "$*" >&2
  exit 2
}

xml_escape() {
  local value=$1
  value=${value//&/\&amp;}
  value=${value//</\&lt;}
  value=${value//>/\&gt;}
  value=${value//\"/\&quot;}
  value=${value//\'/\&apos;}
  printf '%s' "$value"
}

print_plist() {
  local script_path script_dir working_dir node_path search_path hdc_path
  script_path=${BASH_SOURCE[0]}
  while [[ -L "$script_path" ]]; do
    script_dir=$(cd -P -- "$(dirname -- "$script_path")" && pwd)
    script_path=$(readlink "$script_path")
    [[ "$script_path" = /* ]] || script_path=$script_dir/$script_path
  done
  working_dir=$(cd -P -- "$(dirname -- "$script_path")/.." && pwd)
  [[ -f "$working_dir/src/cli.ts" ]] || fail "WorkingDirectory must contain src/cli.ts: $working_dir"
  node_path=${THUMBS_H_NODE-$(command -v node || true)}
  [[ "$node_path" = /* && -f "$node_path" && -x "$node_path" ]] ||
    fail "Node must be an absolute executable file: $node_path"
  search_path=$(dirname -- "$node_path"):/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin
  hdc_path=$(command -v hdc || true)
  if [[ "$hdc_path" = /* ]]; then
    search_path=$(dirname -- "$hdc_path"):$search_path
  fi
  cat <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$(xml_escape "$label")</string>
  <key>ProgramArguments</key>
  <array><string>$(xml_escape "$node_path")</string><string>src/cli.ts</string><string>serve</string></array>
  <key>WorkingDirectory</key><string>$(xml_escape "$working_dir")</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>ProcessType</key><string>Interactive</string>
  <key>StandardOutPath</key><string>$(xml_escape "$log_dir/serve.log")</string>
  <key>StandardErrorPath</key><string>$(xml_escape "$log_dir/serve.log")</string>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>$(xml_escape "$search_path")</string></dict>
</dict>
</plist>
EOF
}

[[ $# = 1 ]] || fail "$usage"
case "$1" in
  plist) print_plist ;;
  install)
    # Validate before writing anything. Restrict permissions from creation onward.
    content=$(print_plist)
    umask 077
    mkdir -p -- "$plist_dir" "$log_dir"
    printf '%s\n' "$content" > "$plist_path"
    chmod 600 "$plist_path"
    if "$launchctl_bin" print "$target" >/dev/null 2>&1; then
      "$launchctl_bin" bootout "$target"
    fi
    "$launchctl_bin" bootstrap "gui/$UID" "$plist_path"
    ;;
  uninstall)
    "$launchctl_bin" bootout "$target" 2>/dev/null || true
    rm -f -- "$plist_path"
    ;;
  restart) "$launchctl_bin" kickstart -k "$target" ;;
  status)
    "$launchctl_bin" print "$target" |
      awk '/^[[:space:]]*(state|pid|last exit (status|code))[[:space:]]*=/ { print }'
    ;;
  *) fail "$usage" ;;
esac
