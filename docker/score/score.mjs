// Turns the marked sheet of a run into the final score. See README.md:
//
//   node docker/score/score.mjs docker/score/results/<run>
import { Problem } from './app.mjs'
import { scoreTheRun } from './run.mjs'

try {
  const folder = process.argv[2]
  if (!folder) throw new Problem('Name the folder of the run: node docker/score/score.mjs docker/score/results/<run>')
  console.log(await scoreTheRun(folder))
} catch (error) {
  console.error(error instanceof Problem ? error.message : error)
  process.exitCode = 1
}
