#!/usr/bin/env bash
# Только учебная конфигурация. Все базы и хранилище создаём заново.
set -euo pipefail
project=$(cd "$(dirname "$0")/.." && pwd -P)
: "${TOOLS:?Сначала выполните install.sh}" "${PLATFORM:?Укажите исполняемый файл 1С}"
: "${DISPLAY:?Нужен экран для Конфигуратора}" "${WORK:?Укажите новый каталог опыта}"
[[ $PLATFORM == /* && -f $PLATFORM && -x $PLATFORM ]] || { echo 'PLATFORM: нужен абсолютный путь к исполняемому файлу 1С' >&2; exit 1; }
[[ $WORK == /* ]] || { echo 'Нужен абсолютный путь WORK' >&2; exit 1; }
[[ $TOOLS == /* && -x $TOOLS/runtime/bin/oscript && -f $TOOLS/oscript_modules/gitsync/src/cmd/gitsync.os ]] || {
  echo 'TOOLS: укажите полный путь к папке с установленными OneScript и gitsync' >&2
  exit 1
}
target=$(realpath -m "$WORK")
[[ $target != "$project"/* ]] || { echo 'Выберите WORK вне проекта' >&2; exit 1; }
# После смены HOME Конфигуратору по-прежнему нужен доступ к исходному экрану X11.
if [[ -n ${XAUTHORITY:-} ]]; then
  if [[ $XAUTHORITY != /* ]]; then export XAUTHORITY="$PWD/$XAUTHORITY"; fi
elif [[ -f "$HOME/.Xauthority" ]]; then
  export XAUTHORITY="$HOME/.Xauthority"
fi
mkdir "$WORK"
cd "$WORK"
mkdir home tmp repo
export HOME="$PWD/home" TMPDIR="$PWD/tmp" GITSYNC_TEMP="$PWD/tmp"
export PATH="$TOOLS/runtime/bin:$PATH" LC_ALL=ru_RU.UTF-8 NO_AT_BRIDGE=1
repo="$PWD/repo"
storage="$PWD/storage"
module=CommonModules/ЗаказыПокупателейКлиентСервер/Ext/Module.bsl
cp -R "$project/src" source

batch() {
  local log="$PWD/$1.log"
  shift
  local code=0
  timeout 120 "$PLATFORM" "$@" /DisableStartupDialogs /DisableStartupMessages /Out "$log" || code=$?
  if [[ -f $log ]]; then cat "$log"; fi
  return "$code"
}

create_base() {
  batch "create-$1" CREATEINFOBASE "File=\"$PWD/$1\";"
}

# У каждого автора своя база, связанная с общим хранилищем.
designer() {
  local log=$1 author=$2
  shift 2
  batch "$log" DESIGNER /F "$PWD/$author" /ConfigurationRepositoryF "$storage" \
    /ConfigurationRepositoryN "$author" "$@"
}

save_version() {
  local number=$1 author=$2 message=$3 file=$module
  if [[ $number == 3 ]]; then
    file=Configuration.xml
    sed -i 's/Пример: заказ/Учебный пример: заказ/' "source/$file"
    grep -q 'Учебный пример: заказ' "source/$file"
  else
    printf '// %s\n' "${4:-$message}" >> "source/$file"
  fi
  printf '%s\n' "$file" > "files-$number.txt"
  designer "lock-$number" "$author" /ConfigurationRepositoryLock
  # Полная загрузка в связанную базу запрещена. Передаём путь внутри выгрузки.
  designer "load-$number" "$author" /LoadConfigFromFiles "$PWD/source" -listFile "$PWD/files-$number.txt"
  designer "commit-$number" "$author" /ConfigurationRepositoryCommit -comment "$message"
}

prepare_storage() {
  create_base Admin
  batch load DESIGNER /F "$PWD/Admin" /LoadConfigFromFiles "$PWD/source"
  designer initial Admin /ConfigurationRepositoryCreate
  save_version 2 Admin 'Комментарий модуля' 'Проверка истории'
  save_version 3 Admin 'Синоним конфигурации'
  save_version 4 Admin 'Дополнение комментария' 'Дополнение'
  create_base Editor
  designer user Admin /ConfigurationRepositoryAddUser -User Editor -Rights LockObjects
  designer bind Editor /ConfigurationRepositoryBindCfg
  save_version 5 Editor 'Проверка второго автора'
}

gitsync() {
  timeout 600 oscript "$TOOLS/oscript_modules/gitsync/src/cmd/gitsync.os" --v8-path "$PLATFORM" "$@"
}

sync_storage() {
  gitsync sync --storage-user Admin "$storage" "$repo"
}

history_size() {
  git -C "$repo" rev-list --count HEAD
}

check_history() {
  git -C "$repo" init
  git -C "$repo" config user.name 'Probe Bot'
  git -C "$repo" config user.email probe@example.com
  gitsync init --storage-user Admin "$storage" "$repo"
  printf '%s\n' 'Admin=Anna Example <admin@example.com>' 'Editor=Eva Example <editor@example.com>' > "$repo/AUTHORS"
  gitsync set-version 0 "$repo"
  sync_storage
  local before tip
  before=$(history_size)
  test "$before" = 5
  tip=$(git -C "$repo" rev-parse HEAD)
  git -C "$repo" show --format= HEAD~3 -- '*.bsl'
  sync_storage
  echo "before=$before repeat=$(history_size)"
  test "$(git -C "$repo" rev-parse HEAD)" = "$tip"

  save_version 6 Editor 'Шестая версия'
  sync_storage
  git -C "$repo" log --format='%h %an %s'
  echo "after=$(history_size)"
  test "$(history_size)" = 6
  test "$(git -C "$repo" rev-parse HEAD^)" = "$tip"
  git -C "$repo" log --reverse --format='%an <%ae> %s' > history.txt
  diff -u - history.txt <<'HISTORY'
Anna Example <admin@example.com> Создание хранилища конфигурации
Anna Example <admin@example.com> Комментарий модуля
Anna Example <admin@example.com> Синоним конфигурации
Anna Example <admin@example.com> Дополнение комментария
Eva Example <editor@example.com> Проверка второго автора
Eva Example <editor@example.com> Шестая версия
HISTORY
  test -z "$(git -C "$repo" status --porcelain)"
}

compare_export() {
  designer export Admin /ConfigurationRepositoryDumpCfg "$PWD/direct.cf" -v 6
  create_base verify
  batch import DESIGNER /F "$PWD/verify" /LoadCfg "$PWD/direct.cf"
  mkdir direct head
  batch dump DESIGNER /F "$PWD/verify" /DumpConfigToFiles "$PWD/direct"
  git -C "$repo" archive HEAD | tar xf - -C head
  echo "git=$(find head -type f | wc -l) direct=$(find direct -type f | wc -l)"
  # Отделяем только два служебных файла в корне, сохраняя их рядом.
  mkdir metadata
  mv head/AUTHORS head/VERSION metadata/
  test -s direct/Configuration.xml
  diff -qr direct head
  echo 'source diff=0'
}

prepare_storage
check_history
compare_export
