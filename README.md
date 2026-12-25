# 1С: одна задача через весь цикл разработки

Версия 1.0.0 — исходное состояние: заказ покупателя без телефона. Проверка: Java 21, Node 24+, затем `node check.ts --install` и `npm run check`.
Скрипт проверки `check.ts` — только точка входа; код ворот лежит в папке `check/` (`core.ts`, `install.ts`, `format.ts`, `lint.ts`, `test.ts`, `gates.ts`, `self-test.ts`).
