# Pi Task Tracker

Track tasks and plan steps in Pi with a progress widget, tool results, and commands.

## Install

AI Agent Kit includes this package by default. For a separate Pi profile, resolve
a commit with `git ls-remote https://github.com/DysektAI/pi-task-tracker.git HEAD`
and install it with `pi install git:github.com/DysektAI/pi-task-tracker@<commit>`.

If your profile uses an older `pi-extensions` release, add `!extensions/task-tracker.ts`
to that package's extension filters before enabling the standalone package. AI Agent Kit
sets the filter automatically. Reload Pi after changing packages.

## Use

- `/tasks` opens the current session's task list.
- `/task-export` writes the current task list to `.pi/TODO.md` in the project.
- `/task-clear` prompts for confirmation and clears the task list.
- `TaskCreate`, `TaskUpdate`, `TaskList`, `TaskGet`, and `update_plan` keep their existing
  names and behavior.

Tasks and plan-step IDs are stored in Pi's session history. Existing tasks are restored
from the active session branch when you resume or switch branches. No file conversion is
needed.

## Development

Use Node.js 22.19+ on 22.x, 23.8+ on 23.x, or 24+. Earlier 23.x releases
lack Zstandard support needed by the Pi SDK.

Run `npm ci --ignore-scripts` and `npm run verify`.
