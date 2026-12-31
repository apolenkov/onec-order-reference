import assert from "node:assert/strict";
import { test } from "node:test";

import { breakRule, verdict } from "./result.ts";

const MISSING = "Предупреждения «Нет телефона» нет";
const DRAFT = '<testcase name="Черновик без телефона"/>';

function report(problem = ""): string {
  const end = problem === "" ? "/>" : `><error>${problem}</error></testcase>`;
  return `<?xml version="1.0"?>
    <testsuites>
      <testsuite tests="3" errors="0" skipped="0" failures="${problem === "" ? "0" : "1"}">
        <properties><property name="ВерсияVA" value="1.2.043.54"/></properties>
        <testcase name="Заказ без телефона"${end}
        <testcase name="Заказ с телефоном"/>
        ${DRAFT}
      </testsuite>
    </testsuites>`;
}

test("все три случая прошли", () => {
  assert.equal(verdict(report()).code, 0);
});

test("нет предупреждения в проведённом заказе без телефона", () => {
  assert.equal(verdict(report(MISSING)).code, 2);
});

test("ошибка чтения не подтверждает поломку правила", () => {
  assert.equal(verdict(report(`Ошибка чтения\n${MISSING}`)).code, 1);
});

test("пропущенный или повторный случай не даёт зелёного результата", () => {
  assert.equal(verdict(report().replace(DRAFT, "")).code, 1);
  assert.equal(verdict(report().replace("Черновик без телефона", "Заказ с телефоном")).code, 1);
});

test("пустой или оборванный отчёт отклоняется", () => {
  assert.equal(verdict("").code, 1);
  assert.equal(verdict(report().trimEnd().slice(0, -1)).code, 1);
});

test("счётчики должны совпадать с результатами", () => {
  assert.equal(verdict(report().replace('errors="0"', 'errors="1"')).code, 1);
});

test("поломка меняет ровно одно правило и сохраняет остальной текст", () => {
  const rule = "Возврат Проведение И ПустаяСтрока(Телефон);";
  assert.equal(breakRule(`\uFEFF\t${rule}\n`), "\uFEFF\tВозврат Ложь;\n");
  assert.throws(() => breakRule(""), /однозначно/u);
  assert.throws(() => breakRule(rule.repeat(2)), /однозначно/u);
});

test("то же предупреждение в другом случае не подтверждает поломку", () => {
  const swapped = report(MISSING)
    .replace("Заказ без телефона", "Первый")
    .replace("Заказ с телефоном", "Заказ без телефона")
    .replace("Первый", "Заказ с телефоном");
  assert.equal(verdict(swapped).code, 1);
});

test("неизвестная разметка вместо результата отклоняется", () => {
  const skipped = '<testcase name="Черновик без телефона"><skipped/></testcase>';
  assert.equal(verdict(report().replace(DRAFT, skipped)).code, 1);
});

test("имена примеров и сообщение в формате Vanessa Automation", () => {
  const actual = report(MISSING + "&gt;.")
    .replace("Заказ без телефона", "Телефон заказа №1")
    .replace("Заказ с телефоном", "Телефон заказа №2")
    .replace("Черновик без телефона", "Телефон заказа №3");
  const result = verdict(actual);
  assert.equal(result.code, 2);
  assert.equal(result.lines[0], "Заказ без телефона — " + MISSING);
});

test("счётчики внутри значения другого атрибута не дают зелёного отчёта", () => {
  const counts = 'tests="3" errors="0" skipped="0" failures="0"';
  assert.equal(verdict(report().replace(counts, `note=' ${counts}'`)).code, 1);
});

test("одинарные кавычки в XML не мешают чтению", () => {
  assert.equal(verdict(report().replaceAll('"', "'")).code, 0);
});

test("знак больше в значении атрибута XML не завершает тег", () => {
  assert.equal(verdict(report().replace('value="1.2.043.54"', 'value="1 > 0"')).code, 0);
});
