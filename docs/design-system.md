# PharmaCraft UI foundation

Код: `studio/apps/web/src/ui/`. Просмотр: `cd studio/apps/web && npm run ui-kit` → http://localhost:5190/
(только для разработки, в `dist/assets/studio.js` не попадает). Старые экраны не тронуты: фундамент
подключается по одному экрану за раз.

Правило: каждое визуальное решение живёт в одном месте.

## Токены
- `src/ui/tokens/tokens.json` — единственный источник. `npm run tokens` генерирует `tokens.css` и
  `tokens.values.ts` (руками не править).
- Два слоя цвета: `primitive` (палитра `--ui-palette-*`) и `semantic` (`--ui-*`, отдельно light и dark).
  Компоненты используют только semantic-токены; палитра в Tailwind не экспортируется.
- Тема: атрибут `data-theme="light|dark"` на `<html>`, ставится до первой отрисовки (скрипт в `<head>`).
- Spacing в пикселях (`--spacing: 4px`), не в rem.

## Как сменить акцентный цвет
В `tokens.json` изменить шкалу `accent-50 … accent-950` (бренд = `accent-900` в light, `accent-100` в dark),
выполнить `npm run tokens`. Больше ничего править не нужно.

## Как добавить вариант кнопки
Одна строка в `variants` в `button.tsx` (и в тип `ButtonVariant`).

## Как добавить новый тип оверлея
Взять три блока: `OverlayBackdrop`, `useMountTransition`, `useModalDialog` (см. `dialog.tsx`, `sheet.tsx`).
Своих backdrop, фокуса и блокировки прокрутки не писать.

## Проверки
`npm run lint` (запрещены hex, `rgb()`, `[...px]`, `shadow-[`, `z-[` в `src/ui`), `npm run typecheck`,
`npm test` (`cn` знает наши токены).
