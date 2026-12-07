/**
 * Test helper for the real-signal test in tests/deepen-task.test.ts.
 * Applies bake-off arm `d` to the eval folder given as argv[2], then runs a
 * child that sleeps, the way run-arms.ts runs the eval runner. The test sends
 * SIGINT mid-sleep and checks the exit code and the links.
 */
import { resolve } from "node:path";
import { bakeoffPlan, withArm } from "../../../rules-evals/deepen-task/arms.ts";
import { runChild } from "../../../rules-evals/deepen-task/run-arms.ts";

const repo = resolve(import.meta.dir, "../../..");
await withArm(bakeoffPlan("d", process.argv[2], repo), () => runChild(["sleep", "3"], { cwd: repo, env: process.env }));
console.log("run finished without a signal");
