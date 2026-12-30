#!/bin/sh
# Neutral stand-in login shell for macOS shell-refresh verification.
# Never prints environment values or credentials.

CTRL_FILE="${QA_SHELL_CTRL:-}"
MODE="normal"
DELAY_MS="0"
EXTRA_PATH=""
NEW_PROG_BIN=""
STANDIN_BIN=""
STANDIN_BIN_NO_AGY=""
FNM_ROOT=""
LOG_FILE=""
DONE_FILE=""
SEQ_FILE=""

if [ -n "$CTRL_FILE" ] && [ -f "$CTRL_FILE" ]; then
  # shellcheck disable=SC1090
  . "$CTRL_FILE"
fi

is_probe=0
probe_kind=""
case "${1:-}" in
  -ilc|-lc|-c)
    case "${2:-}" in
      *__ORCA_LOGIN_SHELL_ENV_START__*)
        is_probe=1
        probe_kind="env"
        ;;
      *__ORCA_SHELL_PATH__*)
        is_probe=1
        probe_kind="path"
        ;;
    esac
    ;;
esac

if [ "$is_probe" = "1" ]; then
  BASE_BIN="$STANDIN_BIN"
  if [ "$MODE" = "no-agy" ] || [ "$MODE" = "new-prog" ]; then
    BASE_BIN="$STANDIN_BIN_NO_AGY"
  fi
  PATH="${BASE_BIN}:/usr/bin:/bin:/usr/sbin:/sbin"
  export PATH

  SEQ="0"
  if [ "$probe_kind" = "env" ] && [ -n "$SEQ_FILE" ]; then
    PREV="0"
    if [ -f "$SEQ_FILE" ]; then
      PREV=$(cat "$SEQ_FILE" 2>/dev/null || echo 0)
    fi
    SEQ=$((PREV + 1))
    printf '%s\n' "$SEQ" > "$SEQ_FILE"
  fi

  if [ "$MODE" = "fnm" ] && [ -n "$FNM_ROOT" ]; then
    FNM_SEQ="$SEQ"
    if [ "$FNM_SEQ" = "0" ]; then
      FNM_SEQ="p$$"
    fi
    FNM_DIR="${FNM_ROOT}/fnm-${FNM_SEQ}"
    mkdir -p "${FNM_DIR}/bin"
    export FNM_MULTISHELL_PATH="$FNM_DIR"
    export PATH="${FNM_DIR}/bin:${PATH}"
    export __MISE_ORIG_PATH="$PATH"
  else
    unset FNM_MULTISHELL_PATH
    unset __MISE_ORIG_PATH
  fi

  if [ "$MODE" = "extra-path" ] && [ -n "$EXTRA_PATH" ]; then
    export PATH="${EXTRA_PATH}:${PATH}"
  fi

  if [ "$MODE" = "new-prog" ] && [ -n "$NEW_PROG_BIN" ]; then
    export PATH="${NEW_PROG_BIN}:${PATH}"
  fi

  if [ -n "$LOG_FILE" ]; then
    TS=$(/usr/bin/perl -MTime::HiRes=time -e 'printf "%d", time()*1000' 2>/dev/null || date +%s000)
    printf '{"t":%s,"pid":%s,"seq":%s,"probe":"%s","mode":"%s"}\n' "$TS" "$$" "$SEQ" "$probe_kind" "$MODE" >> "$LOG_FILE"
  fi

  if [ "$probe_kind" = "env" ] && [ -n "$DELAY_MS" ] && [ "$DELAY_MS" != "0" ]; then
    /usr/bin/perl -e "select(undef,undef,undef,${DELAY_MS}/1000)" 2>/dev/null || sleep 1
  fi

  if [ "$probe_kind" = "env" ] && [ -n "$DONE_FILE" ]; then
    printf '%s\n' "$$" > "$DONE_FILE"
  fi

  exec /bin/sh -c "$2"
fi

# Interactive terminal fallback for terminal case.
if [ -n "$STANDIN_BIN" ]; then
  export PATH="${STANDIN_BIN}:/usr/bin:/bin:/usr/sbin:/sbin"
fi
if [ -n "${HOME:-}" ]; then
  mkdir -p "${HOME}/empty-zdotdir"
  export ZDOTDIR="${HOME}/empty-zdotdir"
fi
exec /bin/zsh "$@"
