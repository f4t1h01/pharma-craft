# PharmaCraft

*Design and Development of an Interactive Platform for Pharmaceutical Molecular Modeling and Analysis*

Образовательная платформа: берёшь известное лекарство, смотришь структуру, меняешь её и
видишь, как меняются свойства молекулы (расчёты на RDKit).

## Первый запуск

Нужны: **Node 24**, **pnpm 10** (`corepack enable`), **Python 3.12**, **uv**. Docker локально не нужен.

```bash
git clone <repo> && cd pharma-craft
cp .env.example .env
pnpm setup      # node + python зависимости, сборка packages
pnpm doctor     # всё должно быть [ok]
pnpm dev        # web :5173 · landing :5174 · api :3000 · chem-engine :8000
```

Открыть http://localhost:5173 и нажать *Calculate*: для парацетамола должно показать `C8H9NO2`.

## Структура

```
apps/web           React: платформа (desktop-only)
apps/landing       React: лендинг (адаптивный)
apps/api           NestJS: API для фронта
apps/chem-engine   Python FastAPI + RDKit: все расчёты
packages/contracts общие типы API
infra/             Docker только для сервера
docs/              git-workflow, ADR, research
scripts/           doctor (проверка репо), guard-branches (хук Claude)
```

## Как работаем

- План работ и сроки: [docs/roadmap.md](docs/roadmap.md)
- Правила для людей и для Claude: [CLAUDE.md](CLAUDE.md)
- Ветки `dev → test → prod`: [docs/git-workflow.md](docs/git-workflow.md)
- Сервер: [infra/README.md](infra/README.md)
