import { spawnSync } from "node:child_process"
// Delegate streaming copy, validation and aggregation to Python stdlib SQLite.
const python = process.env.PYTHON || (process.platform === "win32" ? "python" : "python3")
const args = process.argv.slice(2)
if (!args.length) throw new Error('Dùng: pnpm model:import "/path/to/vi_ngram.db"')
const result = spawnSync(python, ["tools/ngram_db.py", "prepare", ...args], { stdio: "inherit" })
if (result.error) throw result.error
process.exitCode = result.status ?? 1
