# The slides

For the person who gives the presentation of [issue #44](https://github.com/56bar56/hydra-ai-poc/issues/44). The demo in the middle has its own [script](demo-script.md).

12 slides in Hebrew, with what to say in the notes of each one. They are not in this repo. Planned times, 17 minutes and a half together:

| Slides | Minutes |
|---|---|
| 1 to 4: the problem, the idea and the source | 4.5 |
| 5: the demo | 5 |
| 6 and 7: how it works, and how we tested | 2.5 |
| 8 to 10: the score, the failures and the limits | 3 |
| 11 and 12: larger models, and what is next | 2.5 |

## Before presenting

- Fill in every `[__]` and `[…]` on slides 8 and 9, also the computer, from the `score.md` of the [final run](../../docker/score/README.md), and delete their yellow lines. The score must be from the same model and setup as the demo.
- Slide 7 says that the questions were set before the run and that a person checks the facts. Delete its yellow line only when that is true, see [issue #41](https://github.com/56bar56/hydra-ai-poc/issues/41).
- Slide 6 names the model. Change it if the demo uses another one.
- Check the figures on slide 11 again on the pages below.
- Export the slides to a file on the demo computer, and open it once without internet.

## Where the figures of slide 11 are from

Read on 2026-12-30. Nobody has tested these models with the app.

| Model | Parameters | Memory for the model | Licence |
|---|---|---|---|
| [Qwen4-35B-A3B](https://huggingface.co/Qwen/Qwen4-35B-A3B) | 35B with 3B active, plus 20B n-gram embedding and 2B MTP | 37 GB, the size of the [Ollama download](https://ollama.com/library/qwen4/tags) | Apache 2.0 |
| [GLM-5.3-Flash](https://huggingface.co/zai-org/GLM-5.3-Flash) | 320B with 18B active | About 160 GB at 4-bit, our estimate. Ready-made 4-bit files have 157 to 200 GB | MIT |
| [GLM-5.3](https://huggingface.co/zai-org/GLM-5.3) | 753B in its files. About 40B active, from [NVIDIA's page](https://docs.api.nvidia.com/nim/reference/z-ai-glm-5-3), because the model page does not say | About 370 GB at 4-bit, our estimate. Ready-made 4-bit files have 365 to 467 GB | Its own. Very large companies that sell access to models need a review by Z.AI first |

The context and the other parts of the app need memory too.
