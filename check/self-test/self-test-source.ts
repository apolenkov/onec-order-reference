// Поломки и обратные проверки ворот исходников: XML, идентификаторы и политика записи.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { COMMON_MODULE, fail, FORM_MODULE } from "../core.ts";
import { PHONE_LENGTH } from "../gates.ts";
import { xmlProblem } from "../source.ts";
import { git, report, repositoryCopy, type Result, runCopy } from "./self-test-repo-tools.ts";

export const LEGACY_XML_BYTES = Buffer.from("<x>\xcf\xf0</x>", "latin1");
const SOURCE_GREEN = "Ворота «source» зелёные";
const BASE_REF = "refs/remotes/origin/main";

const XML_GATE_CASES = [
  {
    title: "XML с байтами не из UTF-8",
    text: LEGACY_XML_BYTES,
    says: "содержимое не является корректным UTF-8",
  },
  {
    title: "неразрывный пробел вне корня XML",
    text: "\u00A0<a/>",
    says: "текст вне корневого элемента",
  },
  {
    title: "неразрывный пробел между атрибутами XML",
    text: '<a x="1"\u00A0y="2"/>',
    says: "разметка не разбирается",
  },
  {
    title: "неразрывный пробел в XML-декларации",
    text: '<?xml version\u00A0="1.0"?><a/>',
    says: "неверная XML-декларация",
  },
  {
    title: "обратная проверка: пробелы XML и неразрывный пробел в тексте",
    text: '<?xml version="1.0"?>\r\n<a\t x="1">\u00A0</a> \n',
    says: SOURCE_GREEN,
    passes: true,
  },
  { title: "повторный атрибут XML", text: '<a x="1" x="2"/>', says: "повторный атрибут" },
  {
    title: "недопустимая символьная ссылка XML",
    text: "<a>&#0;</a>",
    says: "недопустимая символьная ссылка",
  },
  {
    title: "CDATA вне корня XML",
    text: "<a/><![CDATA[outside]]>",
    says: "CDATA вне корневого элемента",
  },
  {
    title: "двойной дефис внутри XML-комментария",
    text: "<a><!--a--b--></a>",
    says: "неверный XML-комментарий",
  },
  {
    title: "дефис в конце тела XML-комментария",
    text: "<a><!--a---></a>",
    says: "неверный XML-комментарий",
  },
  {
    title: "инструкция XML без имени обработчика",
    text: "<??><a/>",
    says: "неверная инструкция обработки XML",
  },
  {
    title: "инструкция XML без пробела между именем и данными",
    text: "<?task=value?><a/>",
    says: "неверная инструкция обработки XML",
  },
  {
    title: "обратная проверка: правильные XML-комментарий и инструкции",
    text: '<?xml version="1.0"?><?task?><a><!-- a-b & < --><?task data?><?xml-stylesheet type="text/xsl"?></a>',
    says: SOURCE_GREEN,
    passes: true,
  },
  {
    title: "обратная проверка: XML с BOM, кириллицей и настоящим U+FFFD",
    text: "\uFEFF<x>Пример \uFFFD</x>",
    says: SOURCE_GREEN,
    passes: true,
  },
];

function checkXmlGate(): Result[] {
  const root = sourceBaseline();
  const file = path.join(root, "src", "invalid.xml");
  return XML_GATE_CASES.map(({ title, text, says, passes = false }) => {
    writeFileSync(file, text);
    return runCopy(root, { title, args: ["--gate", "source"], passes, says });
  });
}

/** В самопроверке main — исходный коммит одноразового репозитория, не его изменённый HEAD. */
function pinSourceBaseline(root: string): void {
  git(root, "update-ref", BASE_REF, "HEAD");
}

function sourceBaseline(): string {
  const root = repositoryCopy();
  git(root, "commit", "--quiet", "-m", "test: исходная выгрузка");
  pinSourceBaseline(root);
  return root;
}

function checkObjectIdentities(): Result[] {
  const root = sourceBaseline();
  const file = path.join(root, "src", "Documents", "ЗаказПокупателя.xml");
  const original = readFileSync(file, "utf8");
  const mutated = original.replace(
    /<Document uuid="(.)/u,
    (_, c: string) => `<Document uuid="${c === "9" ? "8" : "9"}`,
  );
  writeFileSync(file, mutated);
  git(root, "add", "--all");
  git(root, "commit", "--quiet", "-m", "test: подмена объекта");
  const broken = runCopy(root, {
    title: "подмена uuid в уже изменённом HEAD",
    args: ["--gate", "source"],
    passes: false,
    says: "uuid изменён",
  });
  writeFileSync(file, original);
  const good = runCopy(root, {
    title: "обратная проверка: исходный uuid",
    args: ["--gate", "source"],
    passes: true,
    says: SOURCE_GREEN,
  });
  return [broken, good];
}

const SAMPLE_FIRST =
  '<Attribute uuid="00000000-0000-0000-0000-000000000001"><Properties><Name>Первый</Name></Properties></Attribute>';
const SAMPLE_SECOND =
  '<Attribute uuid="00000000-0000-0000-0000-000000000002"><Properties><Name>Второй</Name></Properties></Attribute>';
const SAMPLE_THIRD =
  '<Attribute uuid="00000000-0000-0000-0000-000000000003"><Properties><Name>Третий</Name></Properties></Attribute>';

function sampleObjects(children: string, comment = "Учебный"): string {
  return `<MetaDataObject><Document uuid="00000000-0000-0000-0000-000000000004"><Properties><Name>Пример</Name><Comment>${comment}</Comment></Properties><ChildObjects>${children}</ChildObjects></Document></MetaDataObject>`;
}

function sampleBaseline(): { root: string; file: string } {
  const root = sourceBaseline();
  const file = path.join(root, "src", "sample.xml");
  writeFileSync(file, sampleObjects(SAMPLE_FIRST + SAMPLE_SECOND));
  git(root, "add", "--all");
  git(root, "commit", "--quiet", "-m", "test: учебные объекты");
  pinSourceBaseline(root);
  return { root, file };
}

function sourceControl(root: string, title: string): Result {
  return runCopy(root, { title, args: ["--gate", "source"], passes: true, says: SOURCE_GREEN });
}

function checkReorderedIdentities(root: string, file: string): Result[] {
  const children = SAMPLE_FIRST + SAMPLE_SECOND;
  const cases = [
    { title: "обратная проверка: изменён комментарий", text: sampleObjects(children, "Другой") },
    { title: "обратная проверка: добавлен объект", text: sampleObjects(children + SAMPLE_THIRD) },
    {
      title: "обратная проверка: объекты переставлены",
      text: sampleObjects(SAMPLE_SECOND + SAMPLE_FIRST),
    },
  ];
  return cases.map(({ title, text }) => {
    writeFileSync(file, text);
    return sourceControl(root, title);
  });
}

function checkIdentityControls(): Result[] {
  const { root, file } = sampleBaseline();
  const good = checkReorderedIdentities(root, file);
  writeFileSync(
    file,
    sampleObjects(SAMPLE_FIRST.replace("000000000001", "000000000009") + SAMPLE_SECOND),
  );
  const nested = runCopy(root, {
    title: "подмена uuid вложенного реквизита",
    args: ["--gate", "source"],
    passes: false,
    says: "uuid изменён",
  });
  git(root, "update-ref", "-d", BASE_REF);
  const absent = runCopy(root, {
    title: "нет доверенной локальной основы",
    args: ["--gate", "source"],
    passes: false,
    says: "исходная основа origin/main недоступна",
  });
  return [...good, nested, absent];
}

const POSTING_CASES = [
  { title: "исключение в обработчике", statement: 'ВызватьИсключение "Стоп";', passes: false },
  {
    title: "исключение в смешанном регистре",
    statement: 'вЫзВаТьИсКлЮчЕнИе "Стоп";',
    passes: false,
  },
  {
    title: "обратная проверка: комментарий",
    statement: '// ВызватьИсключение "Стоп";',
    passes: true,
  },
  { title: "обратная проверка: строка", statement: 'Текст = "ВызватьИсключение";', passes: true },
  {
    title: "обратная проверка: сообщение",
    statement: "СообщениеОТелефоне.Сообщить();",
    passes: true,
  },
];

function checkPostingPolicy(): Result[] {
  const root = sourceBaseline();
  const file = path.join(root, "src", FORM_MODULE);
  const good = readFileSync(file, "utf8");
  const results = POSTING_CASES.map(({ title, statement, passes }) => {
    writeFileSync(file, good.replace("СообщениеОТелефоне.Сообщить();", `$&\n\t\t${statement}`));
    return runCopy(root, {
      title,
      args: ["--gate", "source"],
      passes,
      says: passes ? SOURCE_GREEN : "ВызватьИсключение",
    });
  });
  writeFileSync(
    file,
    `${good}\nПроцедура ДругойОбработчик()\n\tВызватьИсключение "Стоп";\nКонецПроцедуры\n`,
  );
  return [...results, sourceControl(root, "обратная проверка: исключение в другой процедуре")];
}

function checkXmlTexts(): Result[] {
  const xml = ["<a><b></a>", "<a/><a/>", "<a>x & y</a>", "<a b=1/>", "<a>"];
  const good =
    '<?xml version="1.0"?><a b="&amp; &#x20;"><!-- & --><c/><![CDATA[&]]>&#9;&#x1F600;</a>';
  const moreXml = [
    '<a x="1" x="2"/>',
    "<a>&#0;</a>",
    '<a b="&#xD800;"/>',
    "<a>&#x110000;</a>",
    "<a/><![CDATA[outside]]>",
    "<![CDATA[outside]]><a/>",
    "<?xml?><a/>",
    "<a>bad]]></a>",
  ];
  return [
    report(
      "неправильный XML пяти видов",
      xml.every((text) => xmlProblem(text) !== null),
    ),
    report(
      "недопустимые атрибуты, символы, CDATA и декларация XML",
      moreXml.every((text) => xmlProblem(text) !== null),
    ),
    report("обратная проверка: правильный XML", xmlProblem(good) === null),
  ];
}

/** Граничные значения длины относятся к метаданным, а не к выполнению кода 1С. */
function checkPhoneBoundaries(): Result[] {
  const root = sourceBaseline();
  const file = path.join(root, "src", "Documents", "ЗаказПокупателя.xml");
  const original = readFileSync(file, "utf8");
  const cases = [
    { length: 15, passes: false, title: "телефон на один знак короче минимума" },
    { length: 16, passes: true, title: "обратная проверка: телефон ровно минимальной длины" },
    { length: 0, passes: true, title: "обратная проверка: неограниченная длина телефона" },
  ];
  return cases.map(({ length, passes, title }) => {
    const text = original.replace(
      PHONE_LENGTH,
      (_match, prefix: string) => prefix + String(length),
    );
    if (text === original) fail("Самопроверка: не изменена длина телефона в копии.");
    writeFileSync(file, text);
    return runCopy(root, {
      title,
      args: ["--gate", "source"],
      passes,
      says: [
        { title, text: `длина ${String(length)},`, alongside: "Длина телефона:" },
        { title, text: passes ? SOURCE_GREEN : "платформа молча обрежет номер" },
      ],
    });
  });
}

const INVALID_UTF8_BYTE = 0xff;

/** Корректный BOM не гарантирует корректности оставшихся байтов модуля. */
function checkBslUtf8(): Result[] {
  const root = sourceBaseline();
  const file = path.join(root, "src", COMMON_MODULE);
  const original = readFileSync(file);
  const prefix = Buffer.concat([original, Buffer.from("\n// ")]);
  writeFileSync(file, Buffer.concat([prefix, Buffer.from([INVALID_UTF8_BYTE]), Buffer.from("\n")]));
  const broken = runCopy(root, {
    title: "неверный байт UTF-8 после сохранённого BOM в модуле BSL",
    args: ["--gate", "source"],
    passes: false,
    says: [
      {
        title: "Кодировка",
        text: "содержимое не является корректным UTF-8",
        alongside: "Module.bsl",
      },
    ],
  });
  writeFileSync(file, Buffer.concat([prefix, Buffer.from("\uFFFD\n")]));
  const valid = sourceControl(root, "обратная проверка: корректный символ U+FFFD в модуле BSL");
  return [broken, valid];
}

export function checkSourceRepository(): Result[] {
  return [
    ...checkPhoneBoundaries(),
    ...checkBslUtf8(),
    ...checkXmlGate(),
    ...checkPostingPolicy(),
    ...checkObjectIdentities(),
    ...checkIdentityControls(),
    ...checkXmlTexts(),
  ];
}
