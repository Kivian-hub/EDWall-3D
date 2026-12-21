[Documentation](../docs/README.md) · [Русский](#русский)

# Three ways to check a model

Use a fresh project for each exercise. The [quick start](../docs/QUICKSTART.md) names the files in the release ZIPs. All exercises use synthetic data.

## A conflict between two registers

Open **Demo** in Portable. Compare [register-en.xlsx](register-en.xlsx) and [site-update.csv](site-update.csv) for `V3_NE_HI`. Check the conflicting status and both work orders. Follow the passport link to page 2. The project also contains `NEW-007` with no 3D object.

## A duplicate name and a case difference

Choose **Try the review case** in the [live demo](https://kivian-hub.github.io/tectum-3d/). The input files are [review.ifc](review.ifc) and [review.csv](review.csv). The model property for this exercise is **Name**.

| Code | Expected result | Reason |
| --- | --- | --- |
| `MATCH-01` | Linked | One object matches. |
| `REVIEW-01` | Needs review | Two objects have this name. |
| `match-01` | No 3D | Case differs. |

## A valve in two model formats

- In the Portable or Windows ZIP, open `Examples/valve.nwd` via **Model files → NWD**. Expand the tree and load the branch for `V-101`. The release builds this small DbCache sample with the [test fixture generator](../test/nwd-properties-fixture.mjs). See [Navisworks coverage](../packages/nwd-parser/README.md).
- In a fresh project select [unit-02.rvm](unit-02.rvm) and [unit-02.att](unit-02.att) together via **Model files → RVM**. Select `ATT.SPEC` during import. Check that `V-205` has one geometry and `/A150`. See [AVEVA coverage](../packages/rvm-parser/README.md).

## Русский

1. В демо насосной станции проверьте тег `V3_NE_HI`, конфликт статусов, два наряда и страницу 2 паспорта. У `NEW-007` нет геометрии.
2. В веб-демо выберите **Открыть кейс проверки**. В паре `review.ifc` и `review.csv` сравнивается свойство **Name**. Для `MATCH-01` есть один объект, для `REVIEW-01` — два, для `match-01` — ни одного.
3. В новом проекте через **Файлы моделей → NWD** откройте `Examples/valve.nwd` из архива поставки и включите ветку с `V-101`. В другом проекте через **RVM** выберите вместе `unit-02.rvm` и `unit-02.att`. Отметьте `ATT.SPEC` и проверьте значение `/A150` у `V-205`.
