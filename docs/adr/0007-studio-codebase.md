# ADR 0007: PharmaCraft Studio в `studio/` как текущая рабочая сборка

Статус: принято (2026-11-20)

## Контекст

Sayidazam собрал в ветке `saidrasul` полную рабочую систему в папке `studio/`: редактор,
кампании, модель растворимости, свой api и chem-engine, compose. Она ушла дальше каркаса в
`apps/*` и пока дублирует его (web, api, chem-engine).

## Решение

- `studio/` вливаем в `dev` как есть. **Вся дальнейшая разработка идёт в ней** (решение Fatih,
  2026-11-20), пока только web-версия. Цель ближайшего этапа: выложить `studio/` на `test`
  для демонстрации.
- `apps/*` и `packages/contracts` остаются каркасом, не развиваем. Что из них перенести,
  решим позже.
- `studio/` вне pnpm-workspace и исключена из Biome (`biome.json`), у неё свои npm-lock и
  Docker (`studio/compose.yaml`). Проверки: `cd studio/apps/api && npm test`,
  `cd studio/engine && python -m pytest`, сборка фронта `cd studio/apps/web && npm run build`.
- Зоны внутри `studio/` повторяют прежние (см. `.github/CODEOWNERS`): web — Umidjon,
  api — Sayidazam, engine/research/infra — Fatih.

## Дальше (мелкими коммитами)

Приведение `studio/` к нашим правилам (контракты и `models.py`, единый менеджер пакетов,
TypeScript, `pnpm check` для `studio/`), подготовка к выкладке на `test` (`infra/`).
