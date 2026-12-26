set -eu
case ${XAUTHORITY:-} in
    ""|/*) ;;
    *) export XAUTHORITY="$PWD/$XAUTHORITY" ;;
esac
cd "$(dirname "$0")"
: "${ONEC:?Укажите путь к 1cv8t}" "${DISPLAY:?Нужен X11}"
case $ONEC in
    /*) [ -f "$ONEC" ] && [ -x "$ONEC" ] ;;
    *) false ;;
esac || { echo 'ONEC: нужен абсолютный путь к исполняемому файлу 1С' >&2; exit 1; }
work=$(mktemp -d "${TMPDIR:-/tmp}/platform.XXXXXXXX")
echo "$work"
base="$work/base"
module=ЗаказыПокупателейКлиентСервер
file="CommonModules/$module/Ext/Module.bsl"
extension=ПробаРасширение
designer() {
    name=$1
    shift
    start=$(date +%s)
    code=0
    timeout 180 "$ONEC" DESIGNER /F "$base" /DisableStartupDialogs /DisableStartupMessages \
        "$@" /Out "$work/$name.log" /DumpResult "$work/$name.result" || code=$?
    result_code=$(sed "1s/^﻿//;s/[[:space:]]*$//" "$work/$name.result")
    echo "$name: $code, $(($(date +%s) - start)) с, DumpResult $result_code"
    test "$result_code" = "$code" || return 1
    cat "$work/$name.log"
    echo
    return "$code"
}
install_extension() {
    mkdir -p "$work/ext/CommonModules/$module/Ext" "$work/ext/Languages"
    cp ext/configuration-source.xml "$work/ext/Configuration.xml"
    cp ext/language.xml "$work/ext/Languages/Русский.xml"
    cp ext/module.xml "$work/ext/CommonModules/$module.xml"
    cp ext/module.bsl "$work/ext/$file"
    designer extension /LoadConfigFromFiles "$work/ext" -Extension "$extension"
    designer apply /UpdateDBCfg -Extension "$extension"
}
rename_method() {
    find "$work/src" -name '*.bsl' -exec sed -i \
        's/НужноПредупреждениеОТелефоне/НужноЛиПредупреждениеОТелефоне/g' {} +
    designer rename /LoadConfigFromFiles "$work/src"
}
cp -R ../../src "$work/src"
timeout 180 "$ONEC" CREATEINFOBASE "File=\"$base\";" /DisableStartupDialogs /DisableStartupMessages /Out "$work/create.log"
