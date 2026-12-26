#!/bin/sh
. "$(dirname "$0")/common.sh"
observe() {
    result="$work/$1.txt"
    timeout 120 "$ONEC" ENTERPRISE /F "$base" /DisableStartupDialogs /DisableStartupMessages \
        /C "$result" /Out "$work/$1.log"
    echo "$1: $(cat "$result")"
    grep -q "$2" "$result"
}
mkdir -p "$work/src/Ext"
cp startup.bsl "$work/src/Ext/ManagedApplicationModule.bsl"
designer load /LoadConfigFromFiles "$work/src" /UpdateDBCfg
observe original Да
install_extension
observe extended Нет
rename_method
designer update /UpdateDBCfg
observe renamed Да
