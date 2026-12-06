# Charmbracelet VHS recording script for dev-loop
# Render locally from the repository root with: vhs docs/assets/demo.tape
Output docs/assets/demo.gif

Require node
Require npx
Require git

Set Shell "bash"
Set FontSize 16
Set Width 1100
Set Height 640
Set Padding 20
Set TypingSpeed 40ms
Set Theme "GitHub Dark"

Hide
Type `export PS1='$ ' TMPDIR=/tmp npm_config_yes=true npm_config_update_notifier=false npm_config_loglevel=error && DEMO_DIR=$(mktemp -d /tmp/demo-app.XXXXXX) && trap 'cd / && rm -rf "$DEMO_DIR"' EXIT && cd "$DEMO_DIR" && git init -q && clear`
Enter
Sleep 800ms
Show

Type "# 1. Initialize any repository for dev-loop (zero npm dependencies)"
Enter
Sleep 400ms
Type "npx github:divydvd/dev-loop init --host copilot"
Enter
Sleep 6s

Type "ls -1 .github/copilot/settings.json docs/flows/INDEX.md AGENTS.md"
Enter
Sleep 2s

Type "# 2. Measure 14-day PR survival and runtime bottlenecks"
Enter
Sleep 400ms
Type "npx github:divydvd/dev-loop metrics --help"
Enter
Sleep 7s

Hide
Type `cd / && rm -rf "$DEMO_DIR"`
Enter
Sleep 500ms
