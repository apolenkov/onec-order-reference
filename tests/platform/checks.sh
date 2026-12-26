#!/bin/sh
. "$(dirname "$0")/common.sh"
checks() {
    designer "$1-modules" /CheckModules -ThinClient -Server -AllExtensions
    designer "$1-config" /CheckConfig -ConfigLogIntegrity -IncorrectReferences -ThinClient \
        -WebClient -Server -ExternalConnection -ThickClientManagedApplication \
        -ThickClientServerManagedApplication -ThickClientOrdinaryApplication -ExtendedModulesCheck \
        -CheckUseModality -CheckUseSynchronousCalls -UnreferenceProcedures -HandlersExistence \
        -EmptyHandlers -AllExtensions
    designer "$1-extension" /CheckCanApplyConfigurationExtensions -AllZones
}
designer load /LoadConfigFromFiles "$work/src" /UpdateDBCfg
install_extension
rename_method
checks before
designer update /UpdateDBCfg
checks after
printf '\nПроцедура ПробаОшибки() Экспорт\n\tНетТакойФункции(1);\n\tЕсли Тогда\nКонецПроцедуры\n' >> "$work/src/$file"
designer bad /LoadConfigFromFiles "$work/src"
status=0
designer syntax /CheckModules -ThinClient -Server || status=$?
test "$status" = 101
grep -q 'Не найден метод' "$work/after-extension.log"
grep -q 'Ожидается выражение' "$work/syntax.log"
sed '1s/^﻿//; /^\/Z/d; /^[[:space:]]*$/d' "$work/before-extension.log" > "$work/before-errors.txt"
test ! -s "$work/before-errors.txt"
