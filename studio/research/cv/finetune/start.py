"""Start deployed training runs; they live in the cloud and do not need this laptop.

  python start.py generic hand hand_real hand_clean     or  arm:seed
"""
import sys

import modal

run = modal.Function.from_name("pharmacraft-finetune", "run")
for spec in sys.argv[1:]:
    arm, _, seed = spec.partition(":")
    print(spec, run.spawn(arm, int(seed or 0)).object_id)
