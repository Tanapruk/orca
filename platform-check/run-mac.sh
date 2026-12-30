set -euo pipefail
export WORKTREE="$PWD" HARNESS_DIR="$RUNNER_TEMP/check" OUT_DIR="$RUNNER_TEMP/results"
export PATH="/opt/homebrew/opt/openssl@3/bin:$PATH"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
test "$(id -g)" = "$EXPECTED_GID"
current=
select_build(){
  if test -n "$current"; then mv out "$RUNNER_TEMP/$current"; fi
  mv "$RUNNER_TEMP/$1" out
  current=$1
}
for name in head base; do
  select_build "$name"
  test "$(id -g)" = "$EXPECTED_GID"
  node "$HARNESS_DIR/driver.cjs" "$name" 2>"$RUNNER_TEMP/$name-stderr.log" || echo "Incomplete $name (exit $?)"
  echo "Completed $name"
done
