# Security Policy

## Abstract
This document explains which versions of `dev-loop` receive security fixes and how to report a vulnerability privately. It also defines the security boundary between Markdown prompt instructions and optional runtime command guards.

## Supported versions

| Version | Supported |
| --- | --- |
| Latest `0.5.x` release on `main` | Yes |
| Older tags | No |

## Security boundary
- The `dev-loop` rules (`com.github.copilot/rules/core.mdc`, `dev-loop-context.md`) and skills (`skills/*/SKILL.md`) are prompt instructions, not a runtime sandbox.
- Prompt instructions guide the coding agent, but instruction-only hosts do not block shell commands such as `git push --force` or `gh pr merge` at the operating-system level.
- Do not put secrets, tokens, passwords, or private personal data in `AGENTS.md`, plans, pull request bodies, screenshots, or commit messages.
- Local scripts (`scripts/*.mjs`) and the Claude `SessionStart` hook (`hooks/session-start`) run with your local user permissions. Review repository hooks and scripts before enabling any plugin or extension.

## How to report a vulnerability
Do not open a public GitHub issue for a security vulnerability.

1. Open a private security advisory at:
   https://github.com/divydvd/dev-loop/security/advisories/new
2. Include the affected file or script path, the host CLI (`copilot`, `claude`, or `gemini`), and minimal reproduction steps.
3. Describe the impact (for example, path traversal, shell injection, secret exposure, or hook bypass).

You will receive an initial response within 7 days. After a fix ships on `main`, we will credit your report in the advisory unless you prefer to stay anonymous.

## Conclusion
Use private GitHub security advisories for all vulnerability reports so users can update before public disclosure. Keep host permissions and sandbox settings configured in your coding CLI alongside `dev-loop`.
