# Feature Parity Matrix (Phase 0 extract, 2026-12-07)

Auto-extracted from code at main HEAD. Rule: a route switches old->new only when its rows are verified (E2E + visual + data diff). Status all `todo` at Phase 0.

## Hash routes (22)

- `#/agents` | old: api/dashboard.js | new: web/src/Agents.tsx | e2e: web/tests/projects-agents-parity.test.mjs | ported (visual/data diff pending checker; read-only slice, tenant switch/hub send stay old UI)
- `#/alerts` | old: api/dashboard.js | new: - | e2e: - | todo
- `#/blockers` | old: api/dashboard.js | new: - | e2e: - | todo
- `#/brain` | old: api/dashboard.js | new: web/src/Brain.tsx | e2e: web/tests/final-routes-parity.test.mjs | ported (visual/data diff fixture checker; read-only slice)
- `#/chain` | old: api/dashboard.js | new: - | e2e: - | todo
- `#/chats` | old: api/dashboard.js | new: web/src/Chats.tsx | e2e: web/tests/timeline-chats-parity.test.mjs | ported (visual/data diff pending checker; read-only slice, send/voice/mark-read stay old UI)
- `#/timeline` | old: api/dashboard.js | new: web/src/Timeline.tsx | e2e: web/tests/timeline-chats-parity.test.mjs | ported (visual/data diff pending checker; rows capped 200 most recent, total stated)
- `#/decisions` | old: api/dashboard.js | new: web/src/Decisions.tsx | e2e: web/tests/decisions-taskflow-parity.test.mjs | ported (visual/data diff pending checker; read-only slice, verdict submit stays old UI)
- `#/devices` | old: api/dashboard.js | new: web/src/Devices.tsx | e2e: web/tests/final-routes-parity.test.mjs | ported (visual/data diff fixture checker; read-only slice)
- `#/finance` | old: api/dashboard.js | new: web/src/Finance.tsx | e2e: web/tests/final-routes-parity.test.mjs | ported (visual/data diff fixture checker; read-only slice)
- `#/goal` | old: api/dashboard.js | new: web/src/Goal.tsx | e2e: web/tests/rest-routes-parity.test.mjs | ported (visual/data diff pending checker; read-only slice, dispatch/discuss stay old UI)
- `#/home` | old: api/dashboard.js | new: web/src/Home.tsx (shell web/src/App.tsx, tokens web/src/tokens.css) | e2e: web/tests/home-parity.test.mjs | ported (visual diff pending checker; ?ui=v2 serve route live in app.py, no hardcoded fallback)
- `#/kanban` | old: api/dashboard.js | new: web/src/Kanban.tsx | e2e: web/tests/kanban-parity.test.mjs | ported (visual/data diff pending checker; read-only slice, drag/detail/filters beyond team stay old UI)
- `#/learning` | old: api/dashboard.js | new: - | e2e: - | todo
- `#/mama` | old: api/dashboard.js | new: - | e2e: - | todo
- `#/mentor-discovery` | old: api/dashboard.js | new: - | e2e: - | todo
- `#/office` | old: api/dashboard.js | new: - | e2e: - | todo
- `#/project` | old: api/dashboard.js | new: - | e2e: - | todo
- `#/projects` | old: api/dashboard.js | new: web/src/Projects.tsx | e2e: web/tests/projects-agents-parity.test.mjs | ported (visual/data diff pending checker; read-only slice, quick-dispatch/next-steps/detail stay old UI)
- `#/risk` | old: api/dashboard.js | new: web/src/Risk.tsx | e2e: web/tests/final-routes-parity.test.mjs | ported (visual/data diff fixture checker; read-only slice)
- `#/search` | old: api/dashboard.js | new: - | e2e: - | todo
- `#/task-flow` | old: api/dashboard.js + api/chunk-task-flow.js | new: web/src/TaskFlow.tsx | e2e: web/tests/decisions-taskflow-parity.test.mjs | ported (visual/data diff pending checker; read-only slice, pan/zoom canvas stays old UI)
- `#/team` | old: api/dashboard.js | new: web/src/Agents.tsx | e2e: web/tests/projects-agents-parity.test.mjs | ported (visual/data diff pending checker; queue alarm parity, aggregate stats pending)

## API endpoints path== (63) + startswith prefixes

- `/api/v1/access` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/access/grants` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/access/grants/revoke` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/access/tenants` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/access/tenants/delete` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/access/tenants/seed` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/access/tenants/status` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/access/tenants/update` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/access/tokens` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/access/tokens/revoke` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/access/tokens/rotate` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/agent-cards` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/agent-session` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/app/apk` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/app/latest` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/app/windows-installer` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/attention/actions` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/automation/pause` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/automation/quick-dispatch` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/background-jobs` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/board` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/board/events` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/brain` | old: api/app.py | new: web/src/Brain.tsx | e2e: web/tests/final-routes-parity.test.mjs | ported (read-only GET, tenant param)
- `/api/v1/brain/brief` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/brain/diff` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/brain/inbox` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/chat/presence` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/chat/read` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/chat/receipt` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/chat/reply` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/chat/threads` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/cross-tasks` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/dashboard` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/decisions` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/dev-mode/comments` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/evidence/search` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/figure-check` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/goal` | old: api/app.py | new: web/src/Goal.tsx | e2e: web/tests/rest-routes-parity.test.mjs | ported (read-only GET)
- `/api/v1/goal/tasks/dispatch` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/health` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/kpi` | old: api/app.py | new: web/src/Kpi.tsx | e2e: web/tests/rest-routes-parity.test.mjs | ported (read-only GET, C3 tenant param)
- `/api/v1/learning/progress` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/login` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/logout` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/mentor-discovery/candidates` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/mentor-discovery/clone` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/metrics/performance` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/metrics/prometheus` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/preferences` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/presence/call` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/problem-registry` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/projects/next-steps` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/projects/next-steps/dispatch` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/push/status` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/push/subscribe` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/push/unsubscribe` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/push/vapid-public-key` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/repo-discovery/candidates` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/repo-discovery/dispatch` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/session` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/strategy-discovery/candidates` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/strategy-discovery/clone` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/task-flow` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/access/*`, `/api/v1/voice-calls*`, `/api/v1/voice-tools/*`, `/api/v1/watcher-config*` (startswith) | todo

## data-* handler attributes (198 distinct)

data-access-copy, data-access-grant, data-access-grant-revoke, data-access-issue, data-access-raw-close, data-access-refresh, data-access-revoke, data-access-rotate, data-access-scope, data-agent-switcher, data-ak-advance, data-ak-col, data-ak-draft, data-ak-problem-filter, data-ak-problem-submit, data-ak-refresh, data-ak-to, data-attention, data-automation-pause, data-brain-close, data-brain-edge, data-brain-node, data-brain-refresh, data-brain-section, data-brain-select, data-brain-zoom, data-brain-zoom-label, data-bwignore, data-chat-close, data-chat-draft, data-chat-menu-toggle, data-chat-message-id, data-chat-mic, data-chat-msgs, data-chat-open, data-chat-panel, data-chat-select, data-chat-send, data-chat-speak, data-chunk-retry, data-col, data-colscroll, data-copy-report, data-critical, data-decide, data-decision-slide, data-density, data-dev-close, data-dev-comment, data-dev-dispatch, data-dev-jump, data-dev-kind, data-dev-new-page, data-dev-page-comment, data-dev-panel, data-dev-panel-close, data-dev-pin, data-dev-plus, data-dev-plus-end, data-dev-refresh, data-dev-toggle, data-device-card, data-device-toggle, data-done-context, data-done-more, data-done-total, data-draft, data-driven, data-evidence-search, data-filter, data-flow-period, data-form-type, data-generated-at, data-goal-discuss, data-goal-dispatch, data-goal-refresh, data-goal-tab, data-goal-team, data-goal-title, data-goto, data-home-fold, data-home-roadmap-toggle, data-hours, data-hub-chat-thread, data-hub-send, data-install, data-install-dismiss, data-item, data-js, data-kanban-mode, data-kanban-zoom, data-kanban-zoom-label, data-key, data-kpi-period, data-kpi-refresh, data-label, data-layout-key, data-learn-dispatch, data-learn-done, data-learn-expand, data-learn-filter, data-learn-play, data-logout, data-lpignore, data-md-clone, data-md-clone-cancel, data-md-clone-confirm, data-md-mode, data-mentor-stage, data-menu, data-menu-close, data-modal-back, data-modal-close, data-mode-toggle, data-nav, data-next-completed, data-next-discuss, data-next-dispatch, data-next-refresh, data-next-space, data-next-team, data-next-title, data-nm-action, data-nm-dispatch-selected, data-nm-id, data-nm-refresh, data-nm-scope, data-nm-select, data-nm-select-all, data-nm-select-clear, data-nm-tick, data-notif-toggle, data-org, data-org-close, data-org-expand, data-org-layout, data-org-zoom, data-org-zoom-label, data-overview-edge, data-overview-kanban-team, data-overview-project, data-overview-team, data-overview-toggle, data-page, data-pal, data-panel-resize, data-perf-refresh, data-pin, data-problem-filter, data-problem-refresh, data-push-disable, data-push-enable, data-push-test, data-qd-detail, data-qd-priority, data-qd-submit, data-qd-team, data-qd-title, data-rd-dispatch, data-rd-dispatch-cancel, data-rd-dispatch-confirm, data-rest-toggle, data-rmv-next, data-rmv-project, data-rmv-surface, data-run-queue-team, data-run-team, data-sd-clone, data-sd-clone-cancel, data-sd-clone-confirm, data-state, data-stopwatch-start, data-stopwatch-time, data-stopwatch-updated, data-task, data-tenant-delete, data-tenant-edit, data-tenant-kind, data-tenant-name, data-tenant-set, data-tf-canvas-zoom, data-tf-done-toggle, data-tf-filter, data-tf-inner-zoom, data-tf-refresh, data-tf-toggle, data-theme, data-theme-set, data-toast-action, data-toast-close, data-util-kpi, data-utilization-kpi-headline, data-voice-call-css, data-voice-key-save, data-watcher-cf-save, data-watcher-topic-copy, data-watcher-topic-hide, data-watcher-topic-reveal

## Special modules
- api/office.js (3D), api/voice-call.js, api/presence-anim.js, api/sw.js, web push, chunk-task-flow.js, chunk-learning-data.js, chunk-mentor-discovery-data.js | todo

## Cross-device sync
- ui_preferences: theme/mode/density/kanban/overview/chat/rest/panel width via /api/v1/preferences | todo

## Added by Claude review 2026-12-07 (missing from Phase 0 extract)

Source: `render()` pages map in api/dashboard.js and every "/api/v1/..." literal in api/app.py. Without these rows, these features could be dropped during migration.

### Hash routes (13 missing)

- `#/trading` | old: api/dashboard.js | new: web/src/Trading.tsx | e2e: web/tests/rest-routes-parity.test.mjs | ported (visual/data diff pending checker; read-only slice, no trade control, Demo LOCKED)
- `#/timeline` | old: api/dashboard.js | new: - | e2e: - | todo
- `#/kpi` | old: api/dashboard.js | new: web/src/Kpi.tsx | e2e: web/tests/rest-routes-parity.test.mjs | ported (visual/data diff pending checker; read-only slice)
- `#/org` | old: api/dashboard.js | new: web/src/Org.tsx | e2e: web/tests/rest-routes-parity.test.mjs | ported (visual/data diff pending checker; read-only slice, pan/zoom canvas stays old UI)
- `#/alignment` | old: api/dashboard.js | new: - | e2e: - | todo
- `#/reports` | old: api/dashboard.js | new: - | e2e: - | todo
- `#/audit` | old: api/dashboard.js | new: - | e2e: - | todo
- `#/problems` | old: api/dashboard.js | new: - | e2e: - | todo
- `#/next-moves` | old: api/dashboard.js | new: web/src/NextMoves.tsx | e2e: web/tests/rest-routes-parity.test.mjs | ported (visual/data diff pending checker; read-only slice, dispatch/tick/complete stay old UI, no fixture cards)
- `#/adiba-kanban` | old: api/dashboard.js | new: - | e2e: - | todo
- `#/settings` | old: api/dashboard.js | new: - | e2e: - | todo
- `#/access` | old: api/dashboard.js | new: - | e2e: - | todo
- `#/evidence` | old: api/dashboard.js | new: - | e2e: - | todo

### API endpoints (22 missing)

- `/api/v1/access/cross-pairs/block` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/access/cross-pairs/unblock` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/adiba-kanban` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/adiba-kanban/advance` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/adiba-kanban/create` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/adiba-kanban/problems` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/adiba-kanban/watcher-result` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/chat/messages` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/engines` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/jobs` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/mentors` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/next-moves` | old: api/app.py | new: web/src/NextMoves.tsx | e2e: web/tests/rest-routes-parity.test.mjs | ported (read-only GET)
- `/api/v1/next-moves/cards` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/next-moves/complete` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/next-moves/dispatch` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/next-moves/dispatch-many` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/next-moves/refill` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/next-moves/tick` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/push/test` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/voice-calls` | old: api/app.py | new: web/src/VoiceCalls.tsx | e2e: web/tests/rest-routes-parity.test.mjs | ported (read-only GET list; no old hash route, overlay actions stay old UI)
- `/api/v1/voice-tools` | old: api/app.py | new: - | e2e: - | todo
- `/api/v1/watcher-config` | old: api/app.py | new: - | e2e: - | todo

- `#/voice-calls` | old: api/voice-call.js overlay (no hash route) | new: web/src/VoiceCalls.tsx | e2e: web/tests/rest-routes-parity.test.mjs | ported (visual/data diff pending checker; read-only list, call actions stay old UI)
