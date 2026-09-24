# infra — только для сервера

Локально Docker не нужен. Сервером управляет один человек (владелец сервера).
Настройка самого сервера (nginx, домен, HTTPS, swap) — отдельная задача, здесь её нет.

## Обновить test на сервере

Кто-то в команде попросил «пустить на test», и `dev` смёрджен в `test`. Дальше владелец сервера делает:

```bash
cd ~/pharma-craft-test          # отдельный клон, в нём checkout test
git pull
docker compose -p pharmacraft-test -f infra/docker-compose.yml --env-file infra/env/test.env up -d --build
```

## prod

Так же, но в клоне на ветке `prod` и с `-p pharmacraft-prod --env-file infra/env/prod.env`.
Используется только в самом конце проекта.

## Память (сервер 4 ГБ)

У каждого контейнера стоит `mem_limit`. `--build` на сервере потребляет много памяти.
Если сборка падает с OOM, включите swap: это часть настройки сервера.
