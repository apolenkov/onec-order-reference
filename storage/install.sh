#!/usr/bin/env bash
# Отдельная установка для Linux x86-64. Каталог создаём один раз.
set -euo pipefail
tools=${TOOLS:?Укажите новый каталог для инструментов}
[[ $tools == /* ]] || { echo 'Нужен абсолютный путь TOOLS' >&2; exit 1; }
project=$(cd "$(dirname "$0")/.." && pwd -P)
target=$(realpath -m "$tools")
[[ $target != "$project"/* ]] || { echo 'Выберите TOOLS вне проекта' >&2; exit 1; }
mkdir "$tools"
cd "$tools"
mkdir downloads home tmp
export HOME="$PWD/home" TMPDIR="$PWD/tmp" PATH="$PWD/runtime/bin:$PATH"

download() {
  local url=$1 digest=$2 file="downloads/${1##*/}"
  curl -fLsS "$url" -o "$file"
  printf '%s  %s\n' "$digest" "$file" | sha256sum -c -
}

archive=OneScript-2.2.1-linux-x64.zip
package=gitsync-3.9.2.ospx
download "https://oscript.io/downloads/latest/$archive" \
  314cbe7dea377d087630d3c9a0d4042b2dcc43082b6a4cb7f04ca674a0c1034f
download "https://github.com/oscript-library/gitsync/releases/download/v3.9.2/$package" \
  7223302951502520ed9f1293ea1dba916509467bf294b49934283351af5448af

python3 -m zipfile -e "downloads/$archive" runtime
chmod +x runtime/bin/{oscript,opm}
test "$(oscript -version)" = 2.2.1
opm install --local --skip-create-app "$PWD/downloads/$package"
test -f oscript_modules/gitsync/src/cmd/gitsync.os
