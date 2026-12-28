#!/usr/bin/env bash
# Generate a course for any public GitHub repo and open it in the browser.
#
#   npm run learn owner/repo
#   COURSE_MODEL=gpt-6.2-sol npm run learn owner/repo    # try another model
#
# Uses OPENAI_API_KEY and GITHUB_TOKEN from .env.local and costs real OpenAI
# credit. Doesn't touch the database. Results are kept in ~/Desktop/learn-your-repo.
set -euo pipefail
cd "$(dirname "$0")/../.."

repo="${1:-}"
repo="${repo#https://github.com/}"
repo="${repo%/}"
repo="${repo%.git}"
if [[ ! "$repo" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]]; then
  echo "Usage: npm run learn owner/repo"
  exit 1
fi

out="$HOME/Desktop/learn-your-repo"
name="${repo//\//-}"
mkdir -p "$out"
rm -f "$out/$name.json"
echo "Building a course for $repo. This takes a few minutes."
COURSE_MODEL="${COURSE_MODEL:-gpt-6.1-terra}" COURSE_LIVE="$repo" COURSE_OUT="$out/$name.json" npx vitest run lib/__tests__/course.live.test.ts --disable-console-intercept
node scripts/learn-repo/render.mjs "$out/$name.json" "$out/$name.html"
open "$out/$name.html"
