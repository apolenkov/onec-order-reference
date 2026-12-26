#!/bin/sh
. "$(dirname "$0")/common.sh"
dump() {
    mkdir "$work/$1"
    designer "$1" /DumpConfigToFiles "$work/$1" -listFile "$PWD/list.txt"
    (cd "$work/$1" && find . -type f)
    test -s "$work/$1/$file"
}
designer load /LoadConfigFromFiles "$work/src"
dump before
rename_method
dump after
grep 'Функция НужноПредупреждениеОТелефоне' "$work/before/$file"
grep 'Функция НужноЛиПредупреждениеОТелефоне' "$work/after/$file"
