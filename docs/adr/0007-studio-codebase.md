# ADR 0007: PharmaCraft Studio в `studio/` как текущая рабочая сборка

Статус: принято (2026-11-20)

## Контекст

Sayidazam собрал в ветке `saidrasul` полную рабочую систему в папке `studio/`: редактор,
кампании, модель растворимости, свой api и chem-engine, compose. Она ушла дальше каркаса в
`apps/*` и пока дублирует его (web, api, chem-engine).

## Решение

- `studio/` вливаем в `dev` как есть и считаем текущей рабочей сборкой. Развиваем в ней.
- `apps/*` и `packages/contracts` остаются каркасом, пока не решено, что и как переносить.
- `studio/` вне pnpm-workspace и исключена из Biome (`biome.json`), у неё свои npm-lock и Docker.

## Дальше (мелкими коммитами)

Контракты и `models.py`, дублирование chem-engine, единый менеджер пакетов, TypeScript,
зоны владельцев в CODEOWNERS для `studio/`.
