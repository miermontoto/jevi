#!/usr/bin/env bash
# stop hook de despliegue (sin registrar: se engancha a mano en .claude/settings.json cuando jevi esté en producción).
# reconstruye el contenedor desde el árbol principal, un build a la vez: cada stop deja la marca `pending` y el build en
# curso la recoge al terminar con una pasada más. una sesión dentro de un worktree no despliega. antes de cada build
# exige el submódulo de platform limpio, en el commit que fija el índice y publicado en origin/main: nunca se despliega
# código de platform que no se pueda reproducir. log en $STATE_DIR/deploy.log
set -u

readonly ROOT="$(cd "$(dirname "$0")/.." && pwd)"
readonly STATE_DIR="/tmp/jevi-deploy-$(id -u)"
readonly LOCK="$STATE_DIR/lock"
readonly PENDING="$STATE_DIR/pending"
readonly LOG="$STATE_DIR/deploy.log"
readonly BUILD_TIMEOUT_S=1200
readonly LOG_TAIL_LINES=20
readonly LOG_MAX_LINES=1000
readonly WORKTREE_RE='/\.claude/worktrees/'
readonly SUBMODULE=platform
readonly SUBMODULE_BRANCH=origin/main

# borde del hook: filtra por el cwd de la sesión (json por stdin), marca y lanza el bucle desacoplado
if [ "${1:-}" != "--run" ]; then
  cwd="$(jq -r '.cwd // empty' 2>/dev/null)"
  [[ "$cwd" =~ $WORKTREE_RE ]] && exit 0
  mkdir -p "$STATE_DIR"
  touch "$PENDING"
  setsid -f "$0" --run </dev/null >/dev/null 2>&1
  exit 0
fi

log() { printf '[deploy] %s %s\n' "$(date -Is)" "$1" >>"$LOG"; }

# vacío = desplegable; si no, el motivo del rechazo
submodule_blocker() {
  local status
  status="$(git -C "$ROOT" submodule status -- "$SUBMODULE")" || { echo "sin submódulo $SUBMODULE"; return; }
  case "${status:0:1}" in
    -) echo "submódulo $SUBMODULE sin inicializar"; return ;;
    +) echo "submódulo $SUBMODULE fuera del commit que fija el índice"; return ;;
    U) echo "submódulo $SUBMODULE con conflicto"; return ;;
  esac
  [ -z "$(git -C "$ROOT/$SUBMODULE" status --porcelain)" ] || { echo "submódulo $SUBMODULE con cambios sin commitear"; return; }
  git -C "$ROOT/$SUBMODULE" merge-base --is-ancestor HEAD "$SUBMODULE_BRANCH" 2>/dev/null \
    || echo "submódulo $SUBMODULE en un commit que no está en $SUBMODULE_BRANCH (¿sin push o sin fetch?)"
}

# bucle con candado: quien no lo coge sale (su marca la recoge el que lo tiene). tras soltarlo se re-mira la marca:
# un stop que llegó entre la última pasada y el unlock no se pierde
exec 9>"$LOCK"
while flock -n 9; do
  while [ -e "$PENDING" ]; do
    rm -f "$PENDING"
    blocker="$(submodule_blocker)"
    if [ -n "$blocker" ]; then
      log "rechazado: $blocker"
      continue
    fi
    out="$(cd "$ROOT" && timeout "$BUILD_TIMEOUT_S" docker compose up --build -d 2>&1)"
    status=$?
    log "exit=$status"$'\n'"$(tail -n "$LOG_TAIL_LINES" <<<"$out")"
    tail -n "$LOG_MAX_LINES" "$LOG" >"$LOG.tmp" && mv "$LOG.tmp" "$LOG"
  done
  flock -u 9
  [ -e "$PENDING" ] || exit 0
done
