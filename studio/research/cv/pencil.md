# Pencil drawings on notebook paper

A small check added after the main experiment. It is **not** part of the paper's numbers
(56.7% on degraded photos), and `preprocess.py` is unchanged.

## Images

Twelve molecules, `dist/data/photo-samples/pencil-*.jpg`. **They are AI-generated**: ChatGPT
image generation redrew clean RDKit references as pencil sketches on notebook paper, eleven
on squared paper and one on plain paper. Nobody drew or photographed them. We compared
every picture with its reference by eye.

## Problem and method

MolScribe reads the printed squares as bonds. The capture-aware pipeline does not help,
because it sharpens the squares together with the drawing. `pencil.py` removes the ruling:

1. Take the blue channel. Blue ruling almost disappears there, graphite stays dark.
2. Divide by the local paper brightness to remove shadows.
3. Threshold, then keep only long marks that have a dark core.
4. Soften the strokes, crop and pad to a square. The model itself is the same.

## Result (exact structures)

The threshold and smoothing were chosen on the first six drawings. The other six were
generated afterwards and read once with the settings fixed.

| Input | Tuning (6) | Held-out (6) |
|---|---|---|
| Raw photo | 1 | 0 |
| Generic enhancement | 1 | 0 |
| Capture-aware (paper) | 0 | 0 |
| **Pencil preprocessing** | **5** | **5** |

Every prediction is in [results/pencil.csv](results/pencil.csv). The two misses look
convincing, with confidence above 0.8: ibuprofen gets a stereocentre that is not drawn, and
in benzocaine the end of the ethyl group is read as iodine. So confidence alone does not
prove that a structure is right.

The table is for the JPEG files shipped with the app. With the original PNG files the
held-out result was 6 of 6, so one stroke can flip an answer.

## After fine-tuning

The app now uses our fine-tuned weights ([finetune](finetune/README.md)) and shows thirteen
more AI-generated drawings (`hand-*.jpg`): pencil and pen, squared and ruled paper, messier
strokes. We compared them with their references by eye. None of these drugs was trained on.
The service reads each photo twice and the more confident valid reading comes first.

| Reading, fine-tuned model | Exact structures (25 drawings) |
|---|---|
| Notebook lines removed | 23 |
| Photo as it is | 21 |
| **First answer in the app** | **22** |

For the three misses (fluconazole, mefenamic acid, phenacetin) the second reading is right and
the app offers both. Rows are in [finetune/results/site_samples.csv](finetune/results/site_samples.csv);
`finetune/check_samples.py` repeats the check. The app's gallery leaves out salicylic acid,
which is on plain paper.

## Limits

- Generated images are a demonstration, not an accuracy estimate.
- Real pencil drawings were not measured. Real handwriting is messier than these pictures.
- Pencil only, with blue ruling. Crop out red margin lines and everything that is not paper.

Reproduce, from `studio/`: `ocsr/.venv/Scripts/python research/cv/pencil.py`
