set -euo pipefail
d=$RUNNER_TEMP/check
out=$RUNNER_TEMP/results
CSC="/c/Windows/Microsoft.NET/Framework64/v4.0.30319/csc.exe"
test -x "$CSC"
d_win=$(cygpath -w "$d")
MSYS_NO_PATHCONV=1 "$CSC" -nologo -optimize+ "-out:${d_win}\\wincred.exe" "${d_win}\\wincred.cs"
MSYS_NO_PATHCONV=1 "$CSC" -nologo -optimize+ "-out:${d_win}\\stub.exe" "${d_win}\\stub.cs"
# Self-test disposable credential helper on a throwaway target.
printf '{"ok":true}' | "$d/wincred.exe" write "orca-selftest-entry" "selftest"
selftest=$("$d/wincred.exe" read "orca-selftest-entry")
test "$selftest" = '{"ok":true}'
"$d/wincred.exe" delete "orca-selftest-entry"
if "$d/wincred.exe" check "orca-selftest-entry"; then
  echo "Self-test cleanup failed"
  exit 1
fi
echo "wincred selftest ok" > "$out/checksums"
cd "$GITHUB_WORKSPACE"
git fetch --quiet --depth=1 https://github.com/stablyai/orca.git "$1"
for name in base head; do
  if [ "$name" = base ]; then
    git checkout -q --detach "$1"
  else
    git checkout -q --detach "$2"
  fi
  git rev-parse HEAD >> "$out/checksums"
  if ! pnpm run build:electron-vite --mode e2e > "$RUNNER_TEMP/build-$name.log" 2>&1; then
    tail -30 "$RUNNER_TEMP/build-$name.log"
    exit 1
  fi
  mv out "$RUNNER_TEMP/$name"
done
