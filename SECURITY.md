# Security policy

- Private repository. Never change visibility to public.
- Secrets live only in server-side environment files (mode 600) and the
  secure credential flow — never in this repo, issues, or commit messages.
- Every push is scanned (gitleaks in CI + server-side verify before deploy).
  GitHub secret scanning / push protection should stay enabled in repo
  settings; Dependabot alerts should stay on.
- If a secret is ever committed: rotate it first, then remove it from
  history. Deleting the file alone is not enough.
- Report suspected exposure to Alex / Adiba immediately.
