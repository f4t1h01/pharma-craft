# PharmaCraft

*Design and Development of an Interactive Platform for Pharmaceutical Molecular Modeling and Analysis*

Образовательная платформа: берёшь известное лекарство, смотришь структуру, меняешь её и
видишь, как меняются свойства молекулы (расчёты на RDKit).

## Computer Vision final project (4-COV-10-413)

P05, chemical structure recognition from phone photos. Setup, data, settings and the commands that reproduce the results: [studio/research/cv](studio/research/cv/README.md). Paper, poster and demo video: [docs/cv-final](docs/cv-final). Live demo: https://procurement.shaxin.uz (Structure studio, From photo).

## MultiView и Vision Lab

[Запуск на CPU, финальные метрики и демо](studio/research/therapeutic/MULTIVIEW.md) · [Результаты в JSON](studio/research/therapeutic/raw/multiview-v1/final.json) · [Архитектура](studio/research/therapeutic/multiview.py)

Репозиторий содержит обученную сеть для поиска структуры по рисунку и шесть экспериментов по классификации ATC. Для проверки MultiView нужны Git LFS и Python 3.11. Доступ к Modal и видеокарта не требуются. В Studio доступна отдельная компактная модель GraphNet. Полная MultiView запускается локально в Vision Lab.

## Запуск PharmaCraft Studio

Рабочая система отбора кандидатов, редактор структур, модель водной растворимости и кампании находятся в [studio/](studio/README.md). Из корня репозитория запустите Docker Desktop или Docker Engine с Compose и выполните:

```sh
cd studio
docker compose up -d --build
```

Откройте [PharmaCraft](http://localhost:8080) или [проверку модели на отложенных данных](http://localhost:8080/#validation). Свежий браузер создаст отдельную демонстрационную кампанию. Для работы с исходниками и тестами смотрите [инструкцию разработчика](studio/STACK.md). Из папки `studio` командой `python3 scripts/offline.py PharmaCraft.html` можно собрать переносимый файл, который открывается без сервера.

Результаты расчётов и ограничения описаны в [карточке модели](studio/research/solubility/README.md). [Внешняя проверка на AqSolDB](studio/research/solubility/aqsoldb-validation.json) содержит итоговые метрики и построчные прогнозы. Следующая продуктовая задача — применить отбор по растворимости в Candidate review к CSV пользователя с учётом рабочих концентраций, бюджета и обязательных контролей.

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
