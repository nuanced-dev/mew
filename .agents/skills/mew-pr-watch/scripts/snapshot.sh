#!/bin/sh
set -eu

case ${1-} in
  ''|0*|*[!0-9]*) echo "Expected a positive PR number" >&2; exit 2 ;;
esac
[ "$#" -eq 1 ] || exit 2

repo=nuanced-dev/mew
head_sha=$(gh pr view "$1" -R "$repo" --json headRefOid --jq .headRefOid)
[ -n "$head_sha" ] || exit 1
gh pr view "$1" -R "$repo" \
  --json url,state,isDraft,baseRefName,headRefOid,mergeStateStatus,reviewDecision,statusCheckRollup,reviews
for endpoint in "pulls/$1/comments" "issues/$1/comments"; do
  gh api --paginate "repos/$repo/$endpoint" --jq '.[] | {html_url,path,line,body}'
done
if [ "$head_sha" != "$(gh pr view "$1" -R "$repo" --json headRefOid --jq .headRefOid)" ]; then
  echo "PR head changed. Discard this snapshot." >&2
  exit 1
fi
