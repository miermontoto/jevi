#!/usr/bin/env bash
# stop hook de despliegue (sin registrar: se engancha a mano en .claude/settings.json cuando jevi esté en producción).
# reconstruye el contenedor desde el árbol principal, un build a la vez: cada stop deja la marca `pending` y el build en
# curso la recoge al terminar con una pasada más. una sesión dentro de un worktree no despliega. antes de cada build
# exige el submódulo de platform limpio, en el commit que fija el índice y publicado en origin/main: nunca se despliega
# código de platform que no se pueda reproducir. estado (candado, marca y log) en un directorio privado del usuario
set -u

readonly ROOT="$(cd "$(dirname "$0")/.." && pwd)"
readonly STATE_DIR="${XDG_RUNTIME_DIR:-$HOME/.cache}/jevi-deploy"
readonly STATE_DIR_MODE=700
readonly LOCK="$STATE_DIR/lock"
readonly PENDING="$STATE_DIR/pending"
readonly LOG="$STATE_DIR/deploy.log"
readonly BUILD_TIMEOUT_S=1200
readonly LOG_TAIL_LINES=20
readonly LOG_MAX_LINES=1000
readonly WORKTREE_RE='/\.claude/worktrees/'
readonly SUBMODULE=platform
readonly SUBMODULE_BRANCH=origin/main

# todo lo que crea el script (candado, marca, log) nace privado
umask 077

# en un /tmp compartido otro usuario podía adelantarse con un enlace o un fichero y llevar el log o el candado a donde
# quisiera: el directorio de estado tiene que ser real, del usuario y 700, o no se despliega
secure_state_dir() {
  mkdir -p -m "$STATE_DIR_MODE" "$STATE_DIR" 2>/dev/null \
    && [ ! -L "$STATE_DIR" ] \
    && [ "$(stat -c %u "$STATE_DIR")" = "$(id -u)" ] \
    && [ "$(stat -c %a "$STATE_DIR")" = "$STATE_DIR_MODE" ]
}
if ! secure_state_dir; then
  echo "[deploy] $STATE_DIR no es un directorio privado (enlace, de otro usuario o sin modo $STATE_DIR_MODE): no se despliega" >&2
  exit 1
fi

# borde del hook: filtra por el cwd de la sesión (json por stdin), marca y lanza el bucle desacoplado
if [ "${1:-}" != "--run" ]; then
  cwd="$(jq -r '.cwd // empty' 2>/dev/null)"
  [[ "$cwd" =~ $WORKTREE_RE ]] && exit 0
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
    if rotated="$(mktemp "$LOG.XXXXXX")"; then
      tail -n "$LOG_MAX_LINES" "$LOG" >"$rotated" && mv "$rotated" "$LOG" || rm -f "$rotated"
    fi
  done
  flock -u 9
  [ -e "$PENDING" ] || exit 0
done
