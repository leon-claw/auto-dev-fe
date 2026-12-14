#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

SKILLS_SRC="${REPO_ROOT}/skills"
AGY_ADAPTER_SRC="${REPO_ROOT}/adapters/antigravity"

PI_SKILLS_DIR="${HOME}/.pi/agent/skills"
CODEX_SKILLS_DIR="${HOME}/.codex/skills"
AGY_PLUGIN_DIR="${HOME}/.gemini/config/plugins/auto-dev-fe"
LOCAL_BIN_DIR="${HOME}/.local/bin"

MODE="install"
DRY_RUN=0

for arg in "$@"; do
  case "$arg" in
    --uninstall)
      MODE="uninstall"
      ;;
    --dry-run)
      DRY_RUN=1
      ;;
    -h|--help)
      cat <<EOF
Usage: ./scripts/install.sh [--uninstall] [--dry-run]

安装或卸载 auto-dev-fe 的 Skills、Antigravity 插件及 ~/.local/bin CLI 软链接（幂等）。
  --uninstall  干净移除由本脚本创建的软链接和 Antigravity 插件目录
  --dry-run    仅打印将要执行的操作，不修改文件系统
EOF
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 2
      ;;
  esac
done

run_cmd() {
  if [[ "$DRY_RUN" -eq 1 ]]; then
    echo "[dry-run] $*"
  else
    "$@"
  fi
}

link_idempotent() {
  local src="$1"
  local dst="$2"

  if [[ -L "$dst" ]]; then
    local current
    current="$(readlink "$dst")"
    if [[ "$current" == "$src" ]]; then
      echo "[ok] already linked: ${dst} -> ${src}"
      return 0
    fi
    run_cmd rm "$dst"
  elif [[ -e "$dst" ]]; then
    echo "[skip] non-symlink already exists at ${dst}; leaving untouched" >&2
    return 0
  fi

  run_cmd mkdir -p "$(dirname "$dst")"
  run_cmd ln -s "$src" "$dst"
  echo "[linked] ${dst} -> ${src}"
}

unlink_if_owned() {
  local dst="$1"
  local expected_prefix="$2"

  if [[ -L "$dst" ]]; then
    local current
    current="$(readlink "$dst")"
    if [[ "$current" == "${expected_prefix}"* ]]; then
      run_cmd rm "$dst"
      echo "[removed] ${dst}"
    else
      echo "[skip] ${dst} points elsewhere (${current})"
    fi
  fi
}

collect_skill_names() {
  local names=()
  if [[ -d "$SKILLS_SRC" ]]; then
    for d in "${SKILLS_SRC}"/*; do
      if [[ -d "$d" && -f "${d}/SKILL.md" ]]; then
        names+=("$(basename "$d")")
      fi
    done
  fi
  printf '%s\n' "${names[@]}"
}

if [[ "$MODE" == "install" ]]; then
  echo "==> Installing auto-dev-fe from ${REPO_ROOT}"

  # 1. Symlink skills to Pi and Codex
  while IFS= read -r skill; do
    [[ -z "$skill" ]] && continue
    link_idempotent "${SKILLS_SRC}/${skill}" "${PI_SKILLS_DIR}/${skill}"
    link_idempotent "${SKILLS_SRC}/${skill}" "${CODEX_SKILLS_DIR}/${skill}"
  done < <(collect_skill_names)

  # 2. Install Antigravity plugin bundle (~/.gemini/config/plugins/auto-dev-fe/)
  run_cmd mkdir -p "${AGY_PLUGIN_DIR}/skills"
  link_idempotent "${AGY_ADAPTER_SRC}/plugin.json" "${AGY_PLUGIN_DIR}/plugin.json"
  link_idempotent "${AGY_ADAPTER_SRC}/README.md" "${AGY_PLUGIN_DIR}/README.md"
  while IFS= read -r skill; do
    [[ -z "$skill" ]] && continue
    link_idempotent "${SKILLS_SRC}/${skill}" "${AGY_PLUGIN_DIR}/skills/${skill}"
  done < <(collect_skill_names)

  # 3. Link CLI binaries into ~/.local/bin (no /usr/local write required)
  for bin_name in adf adf-kb adf-mcp; do
    bin_src="${REPO_ROOT}/node_modules/.bin/${bin_name}"
    if [[ -e "$bin_src" || -L "$bin_src" ]]; then
      link_idempotent "$bin_src" "${LOCAL_BIN_DIR}/${bin_name}"
    fi
  done

  echo "==> Done. Ensure ${LOCAL_BIN_DIR} is in your PATH."
else
  echo "==> Uninstalling auto-dev-fe links"

  while IFS= read -r skill; do
    [[ -z "$skill" ]] && continue
    unlink_if_owned "${PI_SKILLS_DIR}/${skill}" "${REPO_ROOT}/"
    unlink_if_owned "${CODEX_SKILLS_DIR}/${skill}" "${REPO_ROOT}/"
    unlink_if_owned "${AGY_PLUGIN_DIR}/skills/${skill}" "${REPO_ROOT}/"
  done < <(collect_skill_names)

  unlink_if_owned "${AGY_PLUGIN_DIR}/plugin.json" "${REPO_ROOT}/"
  unlink_if_owned "${AGY_PLUGIN_DIR}/README.md" "${REPO_ROOT}/"

  if [[ -d "${AGY_PLUGIN_DIR}/skills" ]]; then
    run_cmd rmdir "${AGY_PLUGIN_DIR}/skills" 2>/dev/null || true
  fi
  if [[ -d "${AGY_PLUGIN_DIR}" ]]; then
    run_cmd rmdir "${AGY_PLUGIN_DIR}" 2>/dev/null || true
  fi

  for bin_name in adf adf-kb adf-mcp; do
    unlink_if_owned "${LOCAL_BIN_DIR}/${bin_name}" "${REPO_ROOT}/"
  done

  echo "==> Uninstall complete."
fi
