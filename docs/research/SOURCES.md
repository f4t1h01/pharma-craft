# Реестр источников и дальнейшего чтения

Проверено 2026-10-08. Разделяем скачанные данные, выбранные справочники и публикации,
для которых пока доступно только описание/аннотация.

## Данные

| Источник | Статус | Для чего | Условия / ограничения |
| --- | --- | --- | --- |
| [PubChem PUG REST](https://pubchem.ncbi.nlm.nih.gov/docs/pug-rest) | Скачаны 30 записей | Структуры, CID, справочные дескрипторы | Не более 5 запросов/с; наш сбор последовательный, медленнее лимита; provenance по каждой записи |
| [FreeSolv](https://github.com/MobleyLab/FreeSolv) | Скачаны 642 записи и лицензия, commit закреплён | Экспериментальная энергия гидратации, расширенный набор структур | CC BY 4.0 в пределах прав авторов; учитывать оговорки источника |
| [ChEBI](https://www.ebi.ac.uk/chebi/about/) | Источник для следующего этапа, не скачан | Онтология и классы химических сущностей | CC BY 4.0; полезен для контролируемой классификации вместо произвольных тегов |
| [ChEMBL](https://www.ebi.ac.uk/training/online/courses/chembl-quick-tour/accessing-chembl-data/) | Позже, не скачан | Связь соединений, мишеней и экспериментов | CC BY-SA 3.0; bioactivity зависит от assay, единиц, условий и типа измерения |
| [MoleculeNet / DeepChem](https://deepchem.readthedocs.io/en/stable/api_reference/moleculenet.html) | Исследован как направление, не скачан | ESOL / Lipophilicity для отдельной ML-задачи | Lipophilicity содержит logD при pH 7.4; это не Crippen logP. Проверять условия исходного набора |

PubChem не имеет одной автоматически применимой лицензии на всё содержимое:
[документация загрузки](https://pubchem.ncbi.nlm.nih.gov/docs/downloads) и
[данные поставщиков](https://pubchem.ncbi.nlm.nih.gov/docs/data-sources).
Сохранять первоисточник и не смешивать вычисленные свойства с экспериментальными.

## Технологии

- [RDKit Book](https://www.rdkit.org/docs/RDKit_Book.html): парсинг, санитарные проверки,
  валентность и особенности представлений. Основной источник правил движка.
- [Crippen](https://www.rdkit.org/docs/source/rdkit.Chem.Crippen.html): используемый logP.
- [Ketcher](https://github.com/epam/ketcher): кандидат редактора. Standalone использует
  Indigo WASM; авторитет расчётов в PharmaCraft остаётся за RDKit. Внедрение ещё не выполнено.
- [3Dmol.js](https://3dmol.csb.pitt.edu/doc/): кандидат 3D-viewer.

## Публикации: старт литературного обзора

| Работа | Что доступно / статус чтения | Как использовать в курсовой |
| --- | --- | --- |
| [The Effects of Using Touch-Screen Devices on Students’ Molecular Visualization and Representational Competence Skills](https://doi.org/10.1021/ed400674v) | Изучена поисковая аннотация, полный текст не получен | Пример сравнения печатных 2D изображений с управляемыми 3D-представлениями; изучить методику перед выбором заданий |
| [Improving Learning Outcomes in Secondary Chemistry with Visualization-Supported Inquiry Activities](https://doi.org/10.1021/acs.jchemed.9b00205) | Изучена поисковая аннотация, полный текст не получен | Основание исследовать визуализацию вместе с учебными заданиями; школьную выборку нельзя автоматически переносить на студентов |
| [FreeSolv: a database of experimental and calculated hydration free energies](https://doi.org/10.1007/s10822-014-9747-x) | Изучено описание первичного репозитория, не полный текст статьи | Источник происхождения экспериментального набора; цитировать вместе с commit снимка |
| [MoleculeNet: a benchmark for molecular machine learning](https://doi.org/10.1039/C7SC02664A) | Изучена документация набора DeepChem; полный текст статьи не получен | На следующем этапе изучить протоколы разбиения и метрики; не нужен для первого релиза |

Это не систематический обзор и не доказательство эффективности PharmaCraft.
Следующий исследовательский шаг: получить полные тексты, выписать популяцию, размер
выборки, дизайн, измерения, результаты и ограничения в отдельную evidence-таблицу.
Никакие размеры эффектов из недоступных текстов здесь не приписываются.
