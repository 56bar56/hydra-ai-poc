# The slides

For the person who gives the presentation of [issue #44](https://github.com/56bar56/hydra-ai-poc/issues/44). The demo in the middle has its own [script](demo-script.md).

10 slides in Hebrew. The details are in the notes of each slide. They are not in this repo. The times planned in the notes are 18 minutes together. That fits the 15 to 20 minutes of the issue, but the notes of slide 1 promise a quarter of an hour, so shorten something or change that note:

| Slide | Minutes |
|---|---|
| 1: cover | 0.5 |
| 2: the team | 1 |
| 3: the problem and the idea | 2 |
| 4: the demo. Its screenshot is the backup if the app fails | 5 |
| 5: how it works, for everybody | 1 |
| 6: how it works, with the parts of the app | 1.5 |
| 7: how we built it | 1.5 |
| 8: the score and the failures | 3 |
| 9: larger models | 1.5 |
| 10: the limits, what is next, and a question to the audience | 1 |

## Before presenting

- Slide 8 has the score of [run 3](../../docker/score/scores/2026-12-30-run-3.md): 16 of 20, 5 of 5, and 7.8 seconds to the first word. If the model or the setup changes, run [the score](../../docker/score/README.md) again, and change this slide and the notes of slide 9.
- Slides 5 and 6 say that the model gets up to 10 passages. This is `MAX_SOURCES` in [`agent.ts`](../../agent/src/agent.ts). Change them together.
- Give the demo with the model that was scored, `Qwen3 4B (Mac GPU)`.
- Slides 6, 8 and 9 name the model of the demo. Change them if it uses another one.
- Check the figures on slide 9 again on the pages below.
- Export the slides to a file on the demo computer, and open it once without internet.

## Where the figures of slide 9 are from

Read on 2026-12-30. Nobody has tested these models with the app.

The model of the demo, `Qwen3 4B`, has a file of 2.5 GB in Ollama. The area of each planet follows the memory.

| Model | Parameters | Memory for the model | Licence |
|---|---|---|---|
| [Qwen4-35B-A3B](https://huggingface.co/Qwen/Qwen4-35B-A3B) | 35B with 3B active, plus 20B n-gram embedding and 2B MTP | 37 GB, the size of the [Ollama download](https://ollama.com/library/qwen4/tags) | Apache 2.0 |
| [GLM-5.3-Flash](https://huggingface.co/zai-org/GLM-5.3-Flash) | 320B with 18B active | About 160 GB at 4-bit, our estimate. Ready-made 4-bit files have 157 to 200 GB | MIT |
| [GLM-5.3](https://huggingface.co/zai-org/GLM-5.3) | 753B in its files. About 40B active, from [NVIDIA's page](https://docs.api.nvidia.com/nim/reference/z-ai-glm-5-3), because the model page does not say | About 370 GB at 4-bit, our estimate. Ready-made 4-bit files have 365 to 467 GB | Its own. Very large companies that sell access to models need a review by Z.AI first |

The context and the other parts of the app need memory too.
